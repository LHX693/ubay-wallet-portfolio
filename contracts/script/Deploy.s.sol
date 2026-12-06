// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Script, console2} from "forge-std/Script.sol";

import {IEntryPoint} from "account-abstraction/interfaces/IEntryPoint.sol";
import {SimpleAccountFactory} from "account-abstraction/accounts/SimpleAccountFactory.sol";

import {DemoUSD} from "../src/DemoUSD.sol";
import {VerifyingPaymaster} from "../src/paymaster/VerifyingPaymaster.sol";
import {Canonical} from "./Canonical.sol";

/// @notice Deploys the Ubay demo stack. TESTNET/LOCAL ONLY: refuses any chain other than 31337 / 84532.
///
/// Env (all optional on 31337, where anvil default TEST keys are used):
///   DEPLOYER_PK              deployer / DemoUSD owner / paymaster owner
///   SPONSOR_SIGNER_ADDRESS   VerifyingPaymaster signer (the /sponsor service key's address)
///   PAYMASTER_DEPOSIT_WEI    EntryPoint deposit for the paymaster
///   FAUCET_MAX_TOTAL         DemoUSD open-faucet global cap (base units)
///
/// Writes deployments/<chainId>.json.
contract Deploy is Script {
    // anvil default account #0 / #3 — TEST ONLY, publicly known keys, used only on chainId 31337.
    uint256 internal constant ANVIL_DEPLOYER_PK = 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80;
    address internal constant ANVIL_SPONSOR_SIGNER = 0x90F79bf6EB2c4f870365E785982E1f101E93b906;

    uint256 internal constant LOCAL_CHAIN_ID = 31337;
    uint256 internal constant BASE_SEPOLIA_CHAIN_ID = 84532;

    struct Result {
        address entryPoint;
        address simpleAccountFactory;
        address senderCreator;
        address demoUSD;
        address paymaster;
        address deployer;
        address sponsorSigner;
        uint256 paymasterDeposit;
    }

    function run() external virtual returns (Result memory) {
        return _deploy();
    }

    function _deploy() internal returns (Result memory r) {
        uint256 chainId = block.chainid;
        require(
            chainId == LOCAL_CHAIN_ID || chainId == BASE_SEPOLIA_CHAIN_ID,
            "REFUSING_NON_TEST_CHAIN: Deploy only runs on 31337 (anvil) or 84532 (Base Sepolia)"
        );
        bool local = chainId == LOCAL_CHAIN_ID;

        uint256 deployerPk = local ? vm.envOr("DEPLOYER_PK", ANVIL_DEPLOYER_PK) : vm.envUint("DEPLOYER_PK");
        address sponsorSigner =
            local ? vm.envOr("SPONSOR_SIGNER_ADDRESS", ANVIL_SPONSOR_SIGNER) : vm.envAddress("SPONSOR_SIGNER_ADDRESS");
        uint256 deposit = vm.envOr("PAYMASTER_DEPOSIT_WEI", local ? uint256(10 ether) : uint256(0.05 ether));
        uint256 faucetMax = vm.envOr("FAUCET_MAX_TOTAL", uint256(1_000_000e6));

        r.deployer = vm.addr(deployerPk);
        r.sponsorSigner = sponsorSigner;
        r.paymasterDeposit = deposit;

        require(Canonical.CREATE2_DEPLOYER.code.length > 0, "deterministic deployer 0x4e59..956C missing");

        vm.startBroadcast(deployerPk);

        // 1. EntryPoint v0.8 at its canonical CREATE2 address (identical bytecode to Base Sepolia).
        if (Canonical.ENTRYPOINT_V08.code.length == 0) {
            require(local, "EntryPoint v0.8 not found at canonical address on 84532");
            _create2(Canonical.SALT_ENTRYPOINT_V08, Canonical.entryPointInitCode(vm), Canonical.ENTRYPOINT_V08);
            console2.log("deployed EntryPoint v0.8 (canonical)");
        } else {
            console2.log("EntryPoint v0.8 already present");
        }
        r.entryPoint = Canonical.ENTRYPOINT_V08;
        r.senderCreator = address(IEntryPoint(r.entryPoint).senderCreator());

        // 2. SimpleAccountFactory v0.8 at its canonical CREATE2 address (permissionless default for EP 0.8).
        if (Canonical.SIMPLE_ACCOUNT_FACTORY_V08.code.length == 0) {
            _create2(
                Canonical.SALT_FACTORY_V08, Canonical.factoryInitCode(vm), Canonical.SIMPLE_ACCOUNT_FACTORY_V08
            );
            console2.log("deployed SimpleAccountFactory v0.8 (canonical)");
        } else {
            console2.log("SimpleAccountFactory v0.8 already present");
        }
        r.simpleAccountFactory = Canonical.SIMPLE_ACCOUNT_FACTORY_V08;
        require(
            address(SimpleAccountFactory(r.simpleAccountFactory).senderCreator()) == r.senderCreator,
            "factory/EntryPoint mismatch"
        );

        // 3. DEMOUSD (fictional, 6 decimals).
        DemoUSD token = new DemoUSD(r.deployer, faucetMax);
        r.demoUSD = address(token);

        // 4. VerifyingPaymaster + EntryPoint deposit.
        VerifyingPaymaster pm = new VerifyingPaymaster(IEntryPoint(r.entryPoint), sponsorSigner);
        r.paymaster = address(pm);
        if (deposit > 0) pm.deposit{value: deposit}();

        vm.stopBroadcast();

        _write(r, chainId);
    }

    function _create2(bytes32 salt, bytes memory initCode, address expected) internal {
        (bool ok,) = Canonical.CREATE2_DEPLOYER.call(abi.encodePacked(salt, initCode));
        require(ok, "CREATE2 deploy failed");
        require(expected.code.length > 0, "CREATE2 address mismatch (bytecode drift?)");
    }

    function _write(Result memory r, uint256 chainId) internal {
        string memory k = "deployment";
        vm.serializeUint(k, "chainId", chainId);
        vm.serializeString(k, "entryPointVersion", "0.8");
        vm.serializeAddress(k, "entryPoint", r.entryPoint);
        vm.serializeAddress(k, "senderCreator", r.senderCreator);
        vm.serializeAddress(k, "simpleAccountFactory", r.simpleAccountFactory);
        vm.serializeAddress(k, "demoUSD", r.demoUSD);
        vm.serializeUint(k, "demoUSDDecimals", 6);
        vm.serializeAddress(k, "paymaster", r.paymaster);
        vm.serializeAddress(k, "sponsorSigner", r.sponsorSigner);
        vm.serializeAddress(k, "deployer", r.deployer);
        string memory json = vm.serializeUint(k, "paymasterDepositWei", r.paymasterDeposit);
        string memory path = string.concat(vm.projectRoot(), "/deployments/", vm.toString(chainId), ".json");
        vm.writeJson(json, path);
        console2.log("wrote", path);
        console2.log("EntryPoint          ", r.entryPoint);
        console2.log("SimpleAccountFactory", r.simpleAccountFactory);
        console2.log("DemoUSD             ", r.demoUSD);
        console2.log("VerifyingPaymaster  ", r.paymaster);
        console2.log("sponsor signer      ", r.sponsorSigner);
    }
}
