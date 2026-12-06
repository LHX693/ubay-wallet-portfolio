/**
 * pnpm sim:inner-revert — AT-03 "outer tx ok, inner op fails".
 * Sends a sponsored transfer of 1000 DEMOUSD (more than the buyer holds) with fixed gas limits
 * (bundler estimation would refuse a reverting call), then shows: outer tx status=success,
 * UserOperationEvent.success=false, no DEMOUSD moved, paymaster still charged.
 */
import { type Address, decodeErrorResult, decodeEventLog, formatEther } from "viem"
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts"
import { demoUsdAbi, entryPointAbi, fmt, paymasterDeposit, publicClientFor } from "../src/clients.ts"
import { requireBuyer, sendSponsoredTransfer, userOpEventFromNode } from "../src/ops.ts"
import { readState } from "../src/state.ts"

async function main() {
    const state = readState()
    const { ownerPk, account } = requireBuyer(state)
    const receiver: Address = privateKeyToAccount(generatePrivateKey()).address
    const pc = publicClientFor(state)
    const read = (a: Address) =>
        pc.readContract({ address: state.addresses.demoUSD, abi: demoUsdAbi, functionName: "balanceOf", args: [a] })

    const before = await read(account)
    const depBefore = await paymasterDeposit(state)
    const tooMuch = 1000_000_000n // 1000 DEMOUSD
    console.log(`buyer ${account} holds ${fmt(before)} DEMOUSD; sending ${fmt(tooMuch)} (will revert inside execute)`)

    const { userOpHash, client } = await sendSponsoredTransfer(state, ownerPk, receiver, tooMuch, { skipEstimation: true })
    const r = await client.waitForUserOperationReceipt({ hash: userOpHash, timeout: 60_000 })
    const ev = await userOpEventFromNode(state, r.receipt.transactionHash, userOpHash)

    let revertReason = "(none)"
    for (const log of r.logs) {
        try {
            const d = decodeEventLog({ abi: entryPointAbi, data: log.data, topics: log.topics })
            if (d.eventName === "UserOperationRevertReason") {
                const e = decodeErrorResult({ abi: erc20Errors, data: d.args.revertReason })
                revertReason = `${e.errorName}(${e.args?.join(", ")})`
            }
        } catch {}
    }
    const after = await read(account)
    const depAfter = await paymasterDeposit(state)
    const out = {
        userOpHash,
        txHash: r.receipt.transactionHash,
        outerTxStatus: r.receipt.status,
        userOpSuccess: r.success,
        nodeEventSuccess: ev?.success,
        revertReason,
        buyerDemoUSD: `${fmt(before)} -> ${fmt(after)}`,
        receiverDemoUSD: fmt(await read(receiver)),
        paymasterCharged: formatEther(depBefore - depAfter),
    }
    console.log(JSON.stringify(out, null, 2))
    const pass = r.receipt.status === "success" && r.success === false && ev?.success === false && after === before
    console.log(pass ? "RESULT: PASS (inner revert detected; outer tx status alone would have lied)" : "RESULT: FAIL")
    if (!pass) process.exit(1)
}

const erc20Errors = [
    {
        type: "error",
        name: "ERC20InsufficientBalance",
        inputs: [
            { name: "sender", type: "address" },
            { name: "balance", type: "uint256" },
            { name: "needed", type: "uint256" },
        ],
    },
] as const

main().catch((e) => {
    console.error(e instanceof Error ? e.message : e)
    process.exit(1)
})
