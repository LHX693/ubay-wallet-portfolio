/**
 * Off-chain signer for the Ubay VerifyingPaymaster (contracts/src/paymaster/VerifyingPaymaster.sol),
 * EntryPoint v0.8 packed format. Reusable by services/api's /sponsor endpoint: the API runs its
 * policy checks, then calls `signPaymasterData` with SPONSOR_SIGNER_PK.
 *
 * The hash mirrors `VerifyingPaymaster.getHash(userOp, validUntil, validAfter)` exactly:
 *   keccak256(abi.encode(
 *     sender, nonce, keccak256(initCode), keccak256(callData), accountGasLimits,
 *     uint256(paymasterVerificationGasLimit << 128 | paymasterPostOpGasLimit),
 *     preVerificationGas, gasFees, chainId, paymaster, validUntil, validAfter))
 * signed as an EIP-191 personal message. paymasterData = abi.encode(uint48 validUntil, uint48 validAfter) ++ sig(65).
 */
import {
    type Account,
    type Address,
    type Hex,
    concat,
    encodeAbiParameters,
    keccak256,
    pad,
    toHex,
} from "viem"
import { privateKeyToAccount } from "viem/accounts"
import { PAYMASTER_POST_OP_GAS_LIMIT, PAYMASTER_VERIFICATION_GAS_LIMIT } from "./constants.ts"

/** The unpacked (v0.7/v0.8) UserOperation fields the paymaster signature covers. */
export type SponsorableUserOperation = {
    sender: Address
    nonce: bigint
    factory?: Address | null
    factoryData?: Hex | null
    callData: Hex
    callGasLimit: bigint
    verificationGasLimit: bigint
    preVerificationGas: bigint
    maxFeePerGas: bigint
    maxPriorityFeePerGas: bigint
    paymasterVerificationGasLimit?: bigint | null
    paymasterPostOpGasLimit?: bigint | null
}

export type PaymasterFields = {
    paymaster: Address
    paymasterData: Hex
    paymasterVerificationGasLimit: bigint
    paymasterPostOpGasLimit: bigint
}

const packUint128Pair = (high: bigint, low: bigint): Hex =>
    concat([pad(toHex(high), { size: 16 }), pad(toHex(low), { size: 16 })])

/** initCode as the EntryPoint sees it: factory ++ factoryData, or 0x when the account exists. */
export function packInitCode(op: Pick<SponsorableUserOperation, "factory" | "factoryData">): Hex {
    return op.factory ? concat([op.factory, op.factoryData ?? "0x"]) : "0x"
}

/** Mirror of VerifyingPaymaster.getHash (before EIP-191 prefixing). */
export function getPaymasterHash(args: {
    userOperation: SponsorableUserOperation
    paymaster: Address
    chainId: number
    validUntil: number
    validAfter: number
}): Hex {
    const { userOperation: op } = args
    const pmVerif = op.paymasterVerificationGasLimit ?? PAYMASTER_VERIFICATION_GAS_LIMIT
    const pmPostOp = op.paymasterPostOpGasLimit ?? PAYMASTER_POST_OP_GAS_LIMIT
    return keccak256(
        encodeAbiParameters(
            [
                { type: "address" },
                { type: "uint256" },
                { type: "bytes32" },
                { type: "bytes32" },
                { type: "bytes32" },
                { type: "uint256" },
                { type: "uint256" },
                { type: "bytes32" },
                { type: "uint256" },
                { type: "address" },
                { type: "uint48" },
                { type: "uint48" },
            ],
            [
                op.sender,
                op.nonce,
                keccak256(packInitCode(op)),
                keccak256(op.callData),
                packUint128Pair(op.verificationGasLimit, op.callGasLimit),
                (pmVerif << 128n) | pmPostOp,
                op.preVerificationGas,
                packUint128Pair(op.maxPriorityFeePerGas, op.maxFeePerGas),
                BigInt(args.chainId),
                args.paymaster,
                args.validUntil,
                args.validAfter,
            ],
        ),
    )
}

/**
 * Produce signed paymaster fields for a UserOperation.
 *
 * @param signer       viem Account or a hex private key (SPONSOR_SIGNER_PK)
 * @param validUntil   unix seconds; 0 = no expiry (avoid). Default now + 120s
 * @param validAfter   unix seconds. Default now - 30s
 * @returns fields to spread into the UserOperation (also the ERC-7677 pm_getPaymasterData result shape)
 */
export async function signPaymasterData(args: {
    userOperation: SponsorableUserOperation
    paymaster: Address
    chainId: number
    signer: Account | Hex
    validUntil?: number
    validAfter?: number
}): Promise<PaymasterFields & { validUntil: number; validAfter: number; hash: Hex }> {
    const now = Math.floor(Date.now() / 1000)
    const validUntil = args.validUntil ?? now + 120
    const validAfter = args.validAfter ?? Math.max(0, now - 30)
    const paymasterVerificationGasLimit =
        args.userOperation.paymasterVerificationGasLimit ?? PAYMASTER_VERIFICATION_GAS_LIMIT
    const paymasterPostOpGasLimit = args.userOperation.paymasterPostOpGasLimit ?? PAYMASTER_POST_OP_GAS_LIMIT

    const hash = getPaymasterHash({
        userOperation: { ...args.userOperation, paymasterVerificationGasLimit, paymasterPostOpGasLimit },
        paymaster: args.paymaster,
        chainId: args.chainId,
        validUntil,
        validAfter,
    })
    const account = typeof args.signer === "string" ? privateKeyToAccount(args.signer) : args.signer
    if (!account.signMessage) throw new Error("paymaster signer must be a local account")
    const signature = await account.signMessage({ message: { raw: hash } })

    return {
        paymaster: args.paymaster,
        paymasterData: concat([encodeTimeRange(validUntil, validAfter), signature]),
        paymasterVerificationGasLimit,
        paymasterPostOpGasLimit,
        validUntil,
        validAfter,
        hash,
    }
}

/**
 * Stub fields for gas estimation (ERC-7677 pm_getPaymasterStubData): realistic size, dummy signature.
 * The contract returns SIG_VALIDATION_FAILED (no revert) for the dummy, so estimation still works.
 */
export function getPaymasterStubData(paymaster: Address): PaymasterFields {
    const now = Math.floor(Date.now() / 1000)
    return {
        paymaster,
        paymasterData: concat([
            encodeTimeRange(now + 120, 0),
            DUMMY_SIGNATURE,
        ]),
        paymasterVerificationGasLimit: PAYMASTER_VERIFICATION_GAS_LIMIT,
        paymasterPostOpGasLimit: PAYMASTER_POST_OP_GAS_LIMIT,
    }
}

/** 65-byte well-formed dummy ECDSA signature (r ++ s ++ v) used only for gas estimation. */
export const DUMMY_SIGNATURE: Hex = `0x${"ff".repeat(31)}f0${"00".repeat(16)}${"7a".repeat(16)}1c`

function encodeTimeRange(validUntil: number, validAfter: number): Hex {
    return encodeAbiParameters([{ type: "uint48" }, { type: "uint48" }], [validUntil, validAfter])
}
