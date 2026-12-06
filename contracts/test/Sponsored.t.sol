// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test, Vm} from "forge-std/Test.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";

import {IEntryPoint} from "account-abstraction/interfaces/IEntryPoint.sol";
import {PackedUserOperation} from "account-abstraction/interfaces/PackedUserOperation.sol";
import {SimpleAccount} from "account-abstraction/accounts/SimpleAccount.sol";
import {SimpleAccountFactory} from "account-abstraction/accounts/SimpleAccountFactory.sol";
import {BaseAccount} from "account-abstraction/core/BaseAccount.sol";

import {DemoUSD} from "../src/DemoUSD.sol";
import {VerifyingPaymaster} from "../src/paymaster/VerifyingPaymaster.sol";
import {Canonical} from "../script/Canonical.sol";

contract SponsoredFlowTest is Test {
    IEntryPoint ep;
    SimpleAccountFactory factory;
    DemoUSD token;
    VerifyingPaymaster pm;

    uint256 signerPk;
    address signer;
    uint256 ownerPk;
    address buyerOwner;
    address buyer; // counterfactual SimpleAccount
    address receiver = makeAddr("receiver");
    address payable bundler;

    uint256 constant DEPOSIT = 10 ether;

    function setUp() public {
        (address epAddr, address factoryAddr) = Canonical.deployAll(vm);
        ep = IEntryPoint(epAddr);
        factory = SimpleAccountFactory(factoryAddr);

        (signer, signerPk) = makeAddrAndKey("sponsorSigner");
        (buyerOwner, ownerPk) = makeAddrAndKey("buyerOwner");
        bundler = payable(makeAddr("bundler"));

        token = new DemoUSD(address(this), 1_000_000e6);
        pm = new VerifyingPaymaster(ep, signer);
        pm.deposit{value: DEPOSIT}();

        buyer = factory.getAddress(buyerOwner, 0);
        token.mint(buyer, 100e6);

        vm.fee(1 gwei);
        vm.txGasPrice(2 gwei);
    }

    // ---------------------------------------------------------------- helpers

    function _transferCall(address to, uint256 amount) internal view returns (bytes memory) {
        return abi.encodeCall(BaseAccount.execute, (address(token), 0, abi.encodeCall(token.transfer, (to, amount))));
    }

    function _initCode() internal view returns (bytes memory) {
        return abi.encodePacked(address(factory), abi.encodeCall(SimpleAccountFactory.createAccount, (buyerOwner, 0)));
    }

    function _baseOp(bytes memory callData) internal view returns (PackedUserOperation memory op) {
        op.sender = buyer;
        op.nonce = ep.getNonce(buyer, 0);
        op.initCode = buyer.code.length == 0 ? _initCode() : bytes("");
        op.callData = callData;
        op.accountGasLimits = bytes32((uint256(1_000_000) << 128) | uint256(200_000));
        op.preVerificationGas = 60_000;
        op.gasFees = bytes32((uint256(1 gwei) << 128) | uint256(3 gwei));
    }

    function _pmPrefix() internal view returns (bytes memory) {
        return abi.encodePacked(address(pm), uint128(100_000), uint128(0));
    }

    /// Attach paymasterAndData signed by `pk` for window [validAfter, validUntil], then the owner signature.
    function _sponsorAndSign(PackedUserOperation memory op, uint256 pk, uint48 validUntil, uint48 validAfter)
        internal
        view
        returns (PackedUserOperation memory)
    {
        // placeholder signature so getHash sees the final gas-limit fields
        op.paymasterAndData = abi.encodePacked(_pmPrefix(), abi.encode(validUntil, validAfter), new bytes(65));
        bytes32 h = MessageHashUtils.toEthSignedMessageHash(pm.getHash(op, validUntil, validAfter));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, h);
        op.paymasterAndData = abi.encodePacked(_pmPrefix(), abi.encode(validUntil, validAfter), r, s, v);

        (v, r, s) = vm.sign(ownerPk, ep.getUserOpHash(op));
        op.signature = abi.encodePacked(r, s, v);
        return op;
    }

    function _handle(PackedUserOperation memory op) internal {
        PackedUserOperation[] memory ops = new PackedUserOperation[](1);
        ops[0] = op;
        vm.prank(bundler, bundler);
        ep.handleOps(ops, bundler);
    }

    function _findUserOpEvent(Vm.Log[] memory logs)
        internal
        view
        returns (bool found, bool success, uint256 actualGasCost, address paymaster)
    {
        for (uint256 i; i < logs.length; i++) {
            if (logs[i].emitter == address(ep) && logs[i].topics[0] == IEntryPoint.UserOperationEvent.selector) {
                paymaster = address(uint160(uint256(logs[i].topics[3])));
                (, success, actualGasCost,) = abi.decode(logs[i].data, (uint256, bool, uint256, uint256));
                return (true, success, actualGasCost, paymaster);
            }
        }
    }

    // ---------------------------------------------------------------- paymaster unit

    function test_paymaster_acceptsCorrectSignature() public {
        PackedUserOperation memory op =
            _sponsorAndSign(_baseOp(_transferCall(receiver, 10e6)), signerPk, uint48(block.timestamp + 120), 0);
        vm.prank(address(ep));
        (, uint256 validationData) = pm.validatePaymasterUserOp(op, bytes32(0), 1 ether);
        assertEq(validationData & 1, 0, "sig should be valid");
        assertEq(uint48(validationData >> 160), uint48(block.timestamp + 120), "validUntil");
    }

    function test_paymaster_rejectsBadSignature() public {
        (, uint256 wrongPk) = makeAddrAndKey("attacker");
        PackedUserOperation memory op =
            _sponsorAndSign(_baseOp(_transferCall(receiver, 10e6)), wrongPk, uint48(block.timestamp + 120), 0);
        vm.prank(address(ep));
        (, uint256 validationData) = pm.validatePaymasterUserOp(op, bytes32(0), 1 ether);
        assertEq(validationData & 1, 1, "sig must fail");

        PackedUserOperation[] memory ops = new PackedUserOperation[](1);
        ops[0] = op;
        vm.prank(bundler, bundler);
        vm.expectRevert(abi.encodeWithSelector(IEntryPoint.FailedOp.selector, 0, "AA34 signature error"));
        ep.handleOps(ops, bundler);
    }

    function test_paymaster_rejectsTamperedOp() public {
        PackedUserOperation memory op =
            _sponsorAndSign(_baseOp(_transferCall(receiver, 10e6)), signerPk, uint48(block.timestamp + 120), 0);
        // change the amount after sponsorship, re-sign as owner
        op.callData = _transferCall(receiver, 11e6);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(ownerPk, ep.getUserOpHash(op));
        op.signature = abi.encodePacked(r, s, v);
        PackedUserOperation[] memory ops = new PackedUserOperation[](1);
        ops[0] = op;
        vm.prank(bundler, bundler);
        vm.expectRevert(abi.encodeWithSelector(IEntryPoint.FailedOp.selector, 0, "AA34 signature error"));
        ep.handleOps(ops, bundler);
    }

    function test_paymaster_rejectsExpiredValidUntil() public {
        vm.warp(1_000_000);
        PackedUserOperation memory op = _sponsorAndSign(
            _baseOp(_transferCall(receiver, 10e6)), signerPk, uint48(block.timestamp - 1), uint48(block.timestamp - 100)
        );
        vm.prank(address(ep));
        (, uint256 validationData) = pm.validatePaymasterUserOp(op, bytes32(0), 1 ether);
        assertEq(validationData & 1, 0, "sig itself is valid; only the window is expired");

        PackedUserOperation[] memory ops = new PackedUserOperation[](1);
        ops[0] = op;
        vm.prank(bundler, bundler);
        vm.expectRevert(abi.encodeWithSelector(IEntryPoint.FailedOp.selector, 0, "AA32 paymaster expired or not due"));
        ep.handleOps(ops, bundler);
    }

    function test_paymaster_onlyEntryPointCanValidate() public {
        PackedUserOperation memory op =
            _sponsorAndSign(_baseOp(_transferCall(receiver, 10e6)), signerPk, uint48(block.timestamp + 120), 0);
        vm.expectRevert();
        pm.validatePaymasterUserOp(op, bytes32(0), 1 ether);
    }

    function test_paymaster_ownerOps() public {
        address newSigner = makeAddr("newSigner");
        pm.setVerifyingSigner(newSigner);
        assertEq(pm.verifyingSigner(), newSigner);

        vm.prank(receiver);
        vm.expectRevert();
        pm.setVerifyingSigner(receiver);

        address payable sink = payable(makeAddr("sink"));
        pm.withdrawTo(sink, 1 ether);
        assertEq(sink.balance, 1 ether);
        assertEq(ep.balanceOf(address(pm)), DEPOSIT - 1 ether);
    }

    // ---------------------------------------------------------------- end-to-end

    function test_e2e_counterfactualAccountPaysWithZeroEth() public {
        assertEq(buyer.code.length, 0, "account must be counterfactual");
        assertEq(buyer.balance, 0);
        assertEq(buyerOwner.balance, 0);
        uint256 depositBefore = ep.balanceOf(address(pm));

        PackedUserOperation memory op =
            _sponsorAndSign(_baseOp(_transferCall(receiver, 10e6)), signerPk, uint48(block.timestamp + 120), 0);
        assertGt(op.initCode.length, 0, "first op carries factory/factoryData");

        vm.recordLogs();
        _handle(op);
        (bool found, bool success, uint256 gasCost, address paymaster) = _findUserOpEvent(vm.getRecordedLogs());

        assertTrue(found, "UserOperationEvent");
        assertTrue(success, "inner call succeeded");
        assertEq(paymaster, address(pm));
        assertGt(buyer.code.length, 0, "account deployed");
        assertEq(SimpleAccount(payable(buyer)).owner(), buyerOwner);
        assertEq(token.balanceOf(buyer), 90e6);
        assertEq(token.balanceOf(receiver), 10e6);
        assertEq(buyer.balance, 0, "account ETH still 0");
        assertEq(buyerOwner.balance, 0, "owner EOA ETH still 0");
        assertEq(ep.balanceOf(buyer), 0, "account has no EP deposit");
        assertGt(gasCost, 0);
        assertEq(ep.balanceOf(address(pm)), depositBefore - gasCost, "paymaster deposit paid exactly actualGasCost");
    }

    function test_e2e_innerRevert_outerSucceeds_successFalse() public {
        uint256 depositBefore = ep.balanceOf(address(pm));
        PackedUserOperation memory op =
            _sponsorAndSign(_baseOp(_transferCall(receiver, 1000e6)), signerPk, uint48(block.timestamp + 120), 0);

        vm.recordLogs();
        _handle(op); // does NOT revert
        Vm.Log[] memory logs = vm.getRecordedLogs();
        (bool found, bool success, uint256 gasCost,) = _findUserOpEvent(logs);

        assertTrue(found);
        assertFalse(success, "UserOperationEvent.success must be false");
        bool sawRevertReason;
        for (uint256 i; i < logs.length; i++) {
            if (logs[i].topics[0] == IEntryPoint.UserOperationRevertReason.selector) sawRevertReason = true;
        }
        assertTrue(sawRevertReason, "UserOperationRevertReason emitted");
        assertEq(token.balanceOf(buyer), 100e6, "no funds moved");
        assertEq(token.balanceOf(receiver), 0);
        assertGt(buyer.code.length, 0, "account still deployed (validation phase committed)");
        assertEq(ep.getNonce(buyer, 0), 1, "nonce consumed");
        assertEq(ep.balanceOf(address(pm)), depositBefore - gasCost, "paymaster still charged");
        assertEq(buyer.balance, 0);
    }

    function test_e2e_secondOpWithoutInitCode() public {
        _handle(_sponsorAndSign(_baseOp(_transferCall(receiver, 10e6)), signerPk, uint48(block.timestamp + 120), 0));
        PackedUserOperation memory op2 =
            _sponsorAndSign(_baseOp(_transferCall(receiver, 5e6)), signerPk, uint48(block.timestamp + 120), 0);
        assertEq(op2.initCode.length, 0);
        _handle(op2);
        assertEq(token.balanceOf(buyer), 85e6);
        assertEq(token.balanceOf(receiver), 15e6);
    }
}
