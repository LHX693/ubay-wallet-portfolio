/**
 * Small anvil control helpers used by the failure-mode scripts (section 04 §2/§3).
 * All of them talk JSON-RPC to anvil directly; none work on a real network.
 */
import { type Hex, createPublicClient, http, numberToHex } from "viem"
import { anvil } from "viem/chains"
import { LOCAL_CHAIN_ID } from "./constants.ts"

export function anvilClient(rpcUrl: string) {
    return createPublicClient({ chain: anvil, transport: http(rpcUrl) })
}

type AnvilClient = ReturnType<typeof anvilClient>

async function rpc<T>(client: AnvilClient, method: string, params: unknown[] = []): Promise<T> {
    // biome-ignore lint: raw anvil methods are not in viem's typed schema
    return (await client.request({ method: method as any, params: params as any })) as T
}

export async function assertLocal(client: AnvilClient): Promise<void> {
    const id = await client.getChainId()
    if (id !== LOCAL_CHAIN_ID) throw new Error(`REFUSING_NON_TEST_CHAIN: harness only runs on ${LOCAL_CHAIN_ID}, got ${id}`)
}

/** evm_snapshot — returns an id usable once with `revertTo`. */
export const snapshot = (c: AnvilClient) => rpc<Hex>(c, "evm_snapshot")
export const revertTo = (c: AnvilClient, id: Hex) => rpc<boolean>(c, "evm_revert", [id])

/** Mine `n` blocks immediately. */
export const mine = (c: AnvilClient, n = 1) => rpc<null>(c, "anvil_mine", [numberToHex(n)])

/**
 * Pause block production (interval mining and automine) so submitted txs stay pending.
 * `resumeMining` restores the 1s interval used by sim:up.
 */
export async function pauseMining(c: AnvilClient): Promise<void> {
    await rpc(c, "evm_setIntervalMining", [0])
    await rpc(c, "evm_setAutomine", [false])
}

export async function resumeMining(c: AnvilClient, intervalSeconds = 1): Promise<void> {
    await rpc(c, "evm_setAutomine", [false])
    await rpc(c, "evm_setIntervalMining", [intervalSeconds])
}

export const pendingTxCount = async (c: AnvilClient) =>
    (await c.getBlock({ blockTag: "pending" })).transactions.length

/**
 * Reorg helper: given a snapshot taken BEFORE an inclusion, drop everything since then and mine
 * `newBlocks` empty blocks so the old inclusion height now has a different hash.
 */
export async function reorg(c: AnvilClient, snapshotId: Hex, newBlocks = 3): Promise<void> {
    await pauseMining(c)
    const ok = await revertTo(c, snapshotId)
    if (!ok) throw new Error("evm_revert failed (snapshot id already used?)")
    // drop anything the revert left in the pool so the new branch is empty
    await rpc(c, "anvil_dropAllTransactions").catch(() => undefined)
    await mine(c, newBlocks)
    await resumeMining(c)
}

export async function setBalance(c: AnvilClient, address: Hex, wei: bigint): Promise<void> {
    await rpc(c, "anvil_setBalance", [address, numberToHex(wei)])
}
