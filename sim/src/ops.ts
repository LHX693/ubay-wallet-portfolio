import { type Address, type Hex, decodeEventLog, encodeFunctionData, erc20Abi } from "viem"
import { entryPointAbi, publicClientFor, sponsoredClient } from "./clients.ts"
import type { SimState } from "./state.ts"

/** Explicit gas used when bundler estimation must be skipped (e.g. an op whose inner call reverts). */
export const FIXED_GAS = {
    callGasLimit: 120_000n,
    verificationGasLimit: 400_000n,
    preVerificationGas: 80_000n,
} as const

/**
 * Build, sponsor (local paymaster signer), sign and send `execute(token, 0, transfer(to, amount))`.
 * Returns as soon as Alto accepts the op.
 */
export async function sendSponsoredTransfer(
    state: SimState,
    ownerPk: Hex,
    to: Address,
    amount: bigint,
    opts: { skipEstimation?: boolean } = {},
) {
    const { account, client } = await sponsoredClient(state, ownerPk)
    const calls = [
        {
            to: state.addresses.demoUSD,
            value: 0n,
            data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [to, amount] }),
        },
    ]
    const deployed = await account.isDeployed()
    const userOpHash = await client.sendUserOperation({
        calls,
        ...(opts.skipEstimation ? FIXED_GAS : {}),
    })
    return { userOpHash, client, account, wasDeployed: deployed }
}

/** Independent cross-check through the node (not the bundler): find UserOperationEvent in the tx receipt. */
export async function userOpEventFromNode(state: SimState, txHash: Hex, userOpHash: Hex) {
    const receipt = await publicClientFor(state).getTransactionReceipt({ hash: txHash })
    for (const log of receipt.logs) {
        if (log.address.toLowerCase() !== state.addresses.entryPoint.toLowerCase()) continue
        try {
            const ev = decodeEventLog({ abi: entryPointAbi, data: log.data, topics: log.topics })
            if (ev.eventName === "UserOperationEvent" && ev.args.userOpHash === userOpHash) {
                return { outerTxStatus: receipt.status, blockNumber: receipt.blockNumber, blockHash: receipt.blockHash, ...ev.args }
            }
        } catch {}
    }
    return undefined
}

export function requireBuyer(state: SimState): { ownerPk: Hex; account: Address } {
    if (!state.testKeys.buyerOwner || !state.buyer)
        throw new Error("no seeded buyer owner key in sim state — run `pnpm seed-buyer` first")
    return { ownerPk: state.testKeys.buyerOwner, account: state.buyer.account }
}
