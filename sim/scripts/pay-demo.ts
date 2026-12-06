/**
 * pnpm sim:pay-demo [--to <address>] [--amount <DEMOUSD>]
 *
 * End-to-end smoke with no API: the seeded 0-ETH buyer sends a sponsored
 * execute(DEMOUSD, 0, transfer(receiver, 10 DEMOUSD)) through Alto; the local paymaster signer
 * (sim state sponsorSigner key) produces paymasterData. Output is also written to
 * sim/.state/last-smoke.txt.
 */
import { writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { parseArgs } from "node:util"
import { type Address, formatEther, getAddress, parseUnits } from "viem"
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts"
import { balances, demoUsdAbi, fmt, paymasterDeposit, publicClientFor } from "../src/clients.ts"
import { DEMO_PAYMENT, DEMOUSD_DECIMALS } from "../src/constants.ts"
import { requireBuyer, sendSponsoredTransfer, userOpEventFromNode } from "../src/ops.ts"
import { STATE_DIR, readState } from "../src/state.ts"

const { values } = parseArgs({ options: { to: { type: "string" }, amount: { type: "string" } } })

const lines: string[] = []
const log = (s = "") => {
    lines.push(s)
    console.log(s)
}

async function main() {
    const state = readState()
    if (!state.running) throw new Error("sim is not running (pnpm sim:up)")
    const { ownerPk, account } = requireBuyer(state)
    const owner = privateKeyToAccount(ownerPk).address
    // fresh receiver by default (stands in for a per-invoice receiving address)
    const receiver: Address = values.to ? getAddress(values.to) : privateKeyToAccount(generatePrivateKey()).address
    const amount = values.amount ? parseUnits(values.amount, DEMOUSD_DECIMALS) : DEMO_PAYMENT
    const pc = publicClientFor(state)

    const read = (a: Address) =>
        pc.readContract({ address: state.addresses.demoUSD, abi: demoUsdAbi, functionName: "balanceOf", args: [a] })
    const [buyerBefore, receiverBefore, depositBefore] = await Promise.all([read(account), read(receiver), paymasterDeposit(state)])

    log(`# Ubay sim pay-demo (TEST ONLY, chainId ${state.chainId}, EntryPoint v${state.entryPointVersion})`)
    log(`time            ${new Date().toISOString()}`)
    log(`buyer owner EOA ${owner}`)
    log(`buyer account   ${account}`)
    log(`receiver        ${receiver}`)
    log(`amount          ${fmt(amount)} DEMOUSD`)
    log(`before          buyer ${fmt(buyerBefore)} / receiver ${fmt(receiverBefore)} DEMOUSD; paymaster deposit ${formatEther(depositBefore)} ETH`)

    const t0 = Date.now()
    const { userOpHash, client, wasDeployed } = await sendSponsoredTransfer(state, ownerPk, receiver, amount)
    log(`account deployed before op: ${wasDeployed} (${wasDeployed ? "no initCode" : "op carries factory/factoryData"})`)
    log(`userOpHash      ${userOpHash}`)

    const r = await client.waitForUserOperationReceipt({ hash: userOpHash, timeout: 60_000 })
    const ev = await userOpEventFromNode(state, r.receipt.transactionHash, userOpHash)
    const [buyerAfter, receiverAfter, depositAfter] = await Promise.all([read(account), read(receiver), paymasterDeposit(state)])
    const bal = await balances(state, { buyerAccount: account, buyerOwner: owner })

    log(`--- receipt (eth_getUserOperationReceipt) after ${((Date.now() - t0) / 1000).toFixed(1)}s`)
    log(`success         ${r.success}`)
    log(`txHash          ${r.receipt.transactionHash}`)
    log(`block           ${r.receipt.blockNumber}`)
    log(`paymaster       ${r.paymaster}`)
    log(`actualGasCost   ${r.actualGasCost} wei (${formatEther(r.actualGasCost)} ETH)`)
    log(`actualGasUsed   ${r.actualGasUsed}`)
    log(`--- node cross-check (UserOperationEvent from tx receipt)`)
    log(`outer status    ${ev?.outerTxStatus}; event.success ${ev?.success}; event.actualGasCost ${ev?.actualGasCost}`)
    log(`--- balances after`)
    log(`buyer account   ${fmt(buyerAfter)} DEMOUSD, ${bal.buyerAccount.eth} wei ETH`)
    log(`buyer owner EOA ${bal.buyerOwner.eth} wei ETH`)
    log(`receiver        ${fmt(receiverAfter)} DEMOUSD`)
    log(`paymaster dep.  ${formatEther(depositAfter)} ETH (-${formatEther(depositBefore - depositAfter)})`)

    const checks = {
        success: r.success === true && ev?.success === true,
        buyerDebited: buyerBefore - buyerAfter === amount,
        receiverCredited: receiverAfter - receiverBefore === amount,
        buyerEthZero: bal.buyerAccount.eth === 0n && bal.buyerOwner.eth === 0n,
        paymasterPaid: depositBefore - depositAfter === r.actualGasCost,
    }
    const pass = Object.values(checks).every(Boolean)
    log(`--- checks ${JSON.stringify(checks)}`)
    log(pass ? "RESULT: PASS" : "RESULT: FAIL")
    writeFileSync(resolve(STATE_DIR, "last-smoke.txt"), `${lines.join("\n")}\n`)
    if (!pass) process.exit(1)
}

main().catch((e) => {
    console.error(e instanceof Error ? e.message : e)
    process.exit(1)
})
