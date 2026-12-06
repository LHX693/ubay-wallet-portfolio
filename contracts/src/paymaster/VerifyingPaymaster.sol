// SPDX-License-Identifier: GPL-3.0
pragma solidity ^0.8.28;

/* solhint-disable reason-string */

import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";

import {BasePaymaster} from "account-abstraction/core/BasePaymaster.sol";
import {IEntryPoint} from "account-abstraction/interfaces/IEntryPoint.sol";
import {PackedUserOperation} from "account-abstraction/interfaces/PackedUserOperation.sol";
import {UserOperationLib} from "account-abstraction/core/UserOperationLib.sol";
import {_packValidationData} from "account-abstraction/core/Helpers.sol";

/// @title VerifyingPaymaster (Ubay demo, EntryPoint v0.8)
/// @notice Port of the eth-infinitism v0.7 `samples/VerifyingPaymaster.sol` to the v0.8 core
///         (the v0.8.0 tag no longer ships the sample). All sponsorship policy lives off-chain;
///         this contract only checks that an off-chain signer approved the exact op and the
///         time window.
///
/// paymasterAndData layout (v0.7/v0.8 packed):
///   [0:20]    paymaster address
///   [20:36]   paymasterVerificationGasLimit (uint128)
///   [36:52]   paymasterPostOpGasLimit (uint128)
///   [52:116]  abi.encode(uint48 validUntil, uint48 validAfter)  (64 bytes)
///   [116:]    signature (65 bytes, or 64-byte compact) over
///             toEthSignedMessageHash(getHash(userOp, validUntil, validAfter))
///
/// So `paymasterData` (what ERC-7677 / permissionless calls it) = abi.encode(validUntil, validAfter) ++ signature.
contract VerifyingPaymaster is BasePaymaster {
    using UserOperationLib for PackedUserOperation;

    uint256 private constant VALID_TIMESTAMP_OFFSET = PAYMASTER_DATA_OFFSET;
    uint256 private constant SIGNATURE_OFFSET = VALID_TIMESTAMP_OFFSET + 64;

    address public verifyingSigner;

    event VerifyingSignerChanged(address indexed previousSigner, address indexed newSigner);

    constructor(IEntryPoint _entryPoint, address _verifyingSigner) BasePaymaster(_entryPoint) {
        require(_verifyingSigner != address(0), "VP: zero signer");
        verifyingSigner = _verifyingSigner;
        emit VerifyingSignerChanged(address(0), _verifyingSigner);
    }

    /// @notice Rotate the off-chain sponsor signer.
    function setVerifyingSigner(address newSigner) external onlyOwner {
        require(newSigner != address(0), "VP: zero signer");
        emit VerifyingSignerChanged(verifyingSigner, newSigner);
        verifyingSigner = newSigner;
    }

    /// @notice Hash the off-chain signer signs (after EIP-191 prefixing).
    /// @dev Covers every UserOp field except the signature and paymasterData itself; also binds
    ///      chainId and this paymaster address. initCode here is the packed factory++factoryData.
    function getHash(PackedUserOperation calldata userOp, uint48 validUntil, uint48 validAfter)
        public
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encode(
                userOp.sender,
                userOp.nonce,
                keccak256(userOp.initCode),
                keccak256(userOp.callData),
                userOp.accountGasLimits,
                uint256(bytes32(userOp.paymasterAndData[PAYMASTER_VALIDATION_GAS_OFFSET:PAYMASTER_DATA_OFFSET])),
                userOp.preVerificationGas,
                userOp.gasFees,
                block.chainid,
                address(this),
                validUntil,
                validAfter
            )
        );
    }

    function _validatePaymasterUserOp(PackedUserOperation calldata userOp, bytes32, /*userOpHash*/ uint256 /*maxCost*/ )
        internal
        view
        override
        returns (bytes memory context, uint256 validationData)
    {
        (uint48 validUntil, uint48 validAfter, bytes calldata signature) = parsePaymasterAndData(userOp.paymasterAndData);
        require(
            signature.length == 64 || signature.length == 65,
            "VerifyingPaymaster: invalid signature length in paymasterAndData"
        );
        bytes32 hash = MessageHashUtils.toEthSignedMessageHash(getHash(userOp, validUntil, validAfter));
        (address recovered, ECDSA.RecoverError err,) = ECDSA.tryRecover(hash, signature);

        // Do not revert on signature failure: return SIG_VALIDATION_FAILED so simulation can still estimate.
        if (err != ECDSA.RecoverError.NoError || recovered != verifyingSigner) {
            return ("", _packValidationData(true, validUntil, validAfter));
        }
        return ("", _packValidationData(false, validUntil, validAfter));
    }

    function parsePaymasterAndData(bytes calldata paymasterAndData)
        public
        pure
        returns (uint48 validUntil, uint48 validAfter, bytes calldata signature)
    {
        (validUntil, validAfter) = abi.decode(paymasterAndData[VALID_TIMESTAMP_OFFSET:], (uint48, uint48));
        signature = paymasterAndData[SIGNATURE_OFFSET:];
    }
}
