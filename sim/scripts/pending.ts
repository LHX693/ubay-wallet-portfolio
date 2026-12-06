/**
 * pnpm sim:pending [--hold <seconds>] [--leave-paused]
 * AT-02 "submitted, not confirmed": pause anvil block production, send a sponsored 1 DEMOUSD
 * transfer, and show that Alto returned a userOpHash while eth_getUserOperationReceipt stays null.
 * Then resume mining (unless --leave-paused; resume later with --resume) and show inclusion.
 */
import { parseArgs } from "node:util"
import { type Address } from "viem"
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts"
import { anvilClient, assertLocal, pauseMining, pendingTxCount, resumeMining } from "../src/harness.ts"
import { requireBuyer, sendSponsoredTransfer } from "../src/ops.ts"
import { readState } from "../src/state.ts"

const { values } = parseArgs({
    options: {
        hold: { type: "string", default: "5" },
        "leave-paused": { type: "boolean", default: false },
        resume: { type: "boolean", default: false },
    },
})

async function main() {
    const state = readState()
    const ac = anvilClient(state.rpcUrl)
    await assertLocal(ac)
    if (values.resume) {
        await resumeMining(ac)
        console.log("mining resumed (1s interval)")
        return
    }
    const { ownerPk } = requireBuyer(state)
    const receiver: Address = privateKeyToAccount(generatePrivateKey()).address

    await pauseMining(ac)
    const head = await ac.getBlockNumber()
    console.log(`mining paused at block ${head}`)
    try {
        const { userOpHash, client } = await sendSponsoredTransfer(state, ownerPk, receiver, 1_000_000n)
        console.log(`userOpHash ${userOpHash} accepted by Alto`)
        const holdMs = Number(values.hold) * 1000
        const t0 = Date.now()
        while (Date.now() - t0 < holdMs) {
            const receipt = await client.getUserOperationReceipt({ hash: userOpHash }).catch(() => null)
            console.log(
                `t+${((Date.now() - t0) / 1000).toFixed(0)}s head=${await ac.getBlockNumber()} pendingTxs=${await pendingTxCount(ac)} receipt=${receipt ? "FOUND (unexpected)" : "null"}`,
            )
            await new Promise((r) => setTimeout(r, 1000))
        }
        if (values["leave-paused"]) {
            console.log("leaving mining paused; run `pnpm sim:pending --resume` to continue")
            return
        }
        await resumeMining(ac)
        const r = await client.waitForUserOperationReceipt({ hash: userOpHash, timeout: 60_000 })
        console.log(`mining resumed -> included in block ${r.receipt.blockNumber}, success=${r.success}`)
        console.log(r.success ? "RESULT: PASS" : "RESULT: FAIL")
    } catch (e) {
        await resumeMining(ac)
        throw e
    }
}

main().catch((e) => {
    console.error(e instanceof Error ? e.message : e)
    process.exit(1)
})
