/**
 * pnpm seed-buyer [--owner-pk <hex> | --account <address>] [--amount <DEMOUSD>]
 *
 *  (no args)          generate a fresh TEST buyer owner key, compute its counterfactual
 *                     SimpleAccount (factory.getAddress(owner, 0)), mint 100 DEMOUSD to it.
 *  --owner-pk <hex>   use this owner key instead (e.g. VITE_TEST_SIGNER_PK) and compute the account.
 *  --account <addr>   mint straight to an already-computed smart account address (browser-generated key).
 *
 * The account is NOT deployed and neither owner nor account receives ETH; the first sponsored
 * payment op deploys it via factory/factoryData.
 */
import { parseArgs } from "node:util"
import { type Address, type Hex, getAddress, isAddress, isHex, parseUnits } from "viem"
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts"
import { buyerAccount, demoUsdAbi, deployerWallet, fmt, publicClientFor } from "../src/clients.ts"
import { BUYER_FUNDING, DEMOUSD_DECIMALS } from "../src/constants.ts"
import { readState, updateState } from "../src/state.ts"

const { values } = parseArgs({
    options: {
        account: { type: "string" },
        "owner-pk": { type: "string" },
        amount: { type: "string" },
    },
})

async function main() {
    const state = readState()
    if (!state.running) throw new Error("sim is not running (pnpm sim:up)")
    if (values.account && values["owner-pk"]) throw new Error("pass either --account or --owner-pk, not both")
    const amount = values.amount ? parseUnits(values.amount, DEMOUSD_DECIMALS) : BUYER_FUNDING

    let account: Address
    let ownerPk: Hex | undefined
    if (values.account) {
        if (!isAddress(values.account)) throw new Error(`invalid --account ${values.account}`)
        account = getAddress(values.account)
    } else {
        if (values["owner-pk"] && !(isHex(values["owner-pk"]) && values["owner-pk"].length === 66))
            throw new Error("--owner-pk must be a 0x-prefixed 32-byte hex key")
        ownerPk = (values["owner-pk"] as Hex | undefined) ?? generatePrivateKey()
        account = (await buyerAccount(state, ownerPk)).address
    }

    const pc = publicClientFor(state)
    const wallet = deployerWallet(state)
    const hash = await wallet.writeContract({
        address: state.addresses.demoUSD,
        abi: demoUsdAbi,
        functionName: "mint",
        args: [account, amount],
    })
    await pc.waitForTransactionReceipt({ hash })

    const [bal, code, ethAcct] = await Promise.all([
        pc.readContract({ address: state.addresses.demoUSD, abi: demoUsdAbi, functionName: "balanceOf", args: [account] }),
        pc.getCode({ address: account }),
        pc.getBalance({ address: account }),
    ])
    const owner = ownerPk ? privateKeyToAccount(ownerPk).address : undefined
    const ethOwner = owner ? await pc.getBalance({ address: owner }) : undefined

    if (ownerPk && owner) {
        updateState((s) => {
            s.testKeys.buyerOwner = ownerPk
            s.buyer = { owner, account, fundedAt: new Date().toISOString() }
        })
    }

    console.log(
        JSON.stringify(
            {
                note: "TEST ONLY buyer",
                owner: owner ?? "(unknown: --account mode)",
                ownerKeySavedTo: ownerPk ? "sim/.state/sim.json testKeys.buyerOwner" : undefined,
                account,
                deployed: !!code && code !== "0x",
                demoUSD: fmt(bal),
                accountEthWei: ethAcct.toString(),
                ownerEthWei: ethOwner?.toString(),
                mintTx: hash,
            },
            null,
            2,
        ),
    )
}

main().catch((e) => {
    console.error(e instanceof Error ? e.message : e)
    process.exit(1)
})
