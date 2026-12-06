/**
 * pnpm sim:reorg [--depth-blocks <n>]
 * AT-14 "reorg before threshold": evm_snapshot, include a sponsored 1 DEMOUSD transfer, wait one
 * extra block, then evm_revert to the snapshot and mine empty blocks. Shows the tx receipt is gone
 * from the node, the inclusion height has a new block hash, and balances are back — i.e. a worker
 * must re-check receipt + block hash before fulfilling. Also prints what the bundler still claims.
 */
import { parseArgs } from "node:util"
import { type Address } from "viem"
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts"
import { demoUsdAbi, fmt, publicClientFor } from "../src/clients.ts"
import { anvilClient, assertLocal, reorg, snapshot } from "../src/harness.ts"
import { requireBuyer, sendSponsoredTransfer } from "../src/ops.ts"
import { readState } from "../src/state.ts"

const { values } = parseArgs({ options: { "depth-blocks": { type: "string", default: "3" } } })

async function main() {
    const state = readState()
    const ac = anvilClient(state.rpcUrl)
    await assertLocal(ac)
    const pc = publicClientFor(state)
    const { ownerPk, account } = requireBuyer(state)
    const receiver: Address = privateKeyToAccount(generatePrivateKey()).address
    const bal = (a: Address) =>
        pc.readContract({ address: state.addresses.demoUSD, abi: demoUsdAbi, functionName: "balanceOf", args: [a] })

    const before = await bal(account)
    const snap = await snapshot(ac)
    console.log(`snapshot ${snap} at block ${await ac.getBlockNumber()}; buyer ${fmt(before)} DEMOUSD`)

    const { userOpHash, client } = await sendSponsoredTransfer(state, ownerPk, receiver, 1_000_000n)
    const r = await client.waitForUserOperationReceipt({ hash: userOpHash, timeout: 60_000 })
    const h = r.receipt.blockNumber
    const origHash = r.receipt.blockHash
    while ((await ac.getBlockNumber()) < h + 1n) await new Promise((res) => setTimeout(res, 300))
    console.log(`included: tx ${r.receipt.transactionHash} block ${h} (${origHash}); buyer ${fmt(await bal(account))}, receiver ${fmt(await bal(receiver))}`)

    await reorg(ac, snap, Number(values["depth-blocks"]))
    while ((await ac.getBlockNumber()) < h) await new Promise((res) => setTimeout(res, 300))

    const nodeReceipt = await pc.getTransactionReceipt({ hash: r.receipt.transactionHash }).catch(() => null)
    const newBlock = await pc.getBlock({ blockNumber: h })
    const bundlerReceipt = await client.getUserOperationReceipt({ hash: userOpHash }).catch(() => null)
    const after = await bal(account)
    const out = {
        nodeTxReceipt: nodeReceipt ? "STILL PRESENT" : "null (orphaned)",
        blockAtInclusionHeight: { before: origHash, after: newBlock.hash, changed: newBlock.hash !== origHash },
        buyerDemoUSD: `${fmt(before)} -> (paid) -> ${fmt(after)} after reorg`,
        receiverDemoUSD: fmt(await bal(receiver)),
        bundlerStillReportsReceipt: !!bundlerReceipt,
    }
    console.log(JSON.stringify(out, null, 2))
    const pass = !nodeReceipt && newBlock.hash !== origHash && after === before
    console.log(pass ? "RESULT: PASS (inclusion orphaned; never fulfill on a stale block hash)" : "RESULT: FAIL")
    if (!pass) process.exit(1)
}

main().catch((e) => {
    console.error(e instanceof Error ? e.message : e)
    process.exit(1)
})
