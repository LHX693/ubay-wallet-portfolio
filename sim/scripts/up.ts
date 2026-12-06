/**
 * pnpm sim:up — anvil (31337, 1s blocks) + contracts + Alto (EntryPoint v0.8). LOCAL / TEST ONLY.
 */
import { spawn, spawnSync } from "node:child_process"
import { existsSync, mkdirSync, openSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { resolve } from "node:path"
import type { Address } from "viem"
import {
    ALTO_PORT,
    ANVIL_PORT,
    ANVIL_TEST_KEYS,
    CONFIRMATIONS_REQUIRED,
    ENTRYPOINT_ADDRESS,
    LOCAL_CHAIN_ID,
} from "../src/constants.ts"
import { CONTRACTS_DIR, SIM_ROOT, STATE_DIR, STATE_FILE, type SimState, writeState } from "../src/state.ts"
import { privateKeyToAccount } from "viem/accounts"

const RPC_URL = `http://127.0.0.1:${ANVIL_PORT}`
const BUNDLER_URL = `http://127.0.0.1:${ALTO_PORT}`

function foundryBin(name: string): string {
    const local = resolve(homedir(), ".foundry/bin", name)
    return existsSync(local) ? local : name
}

async function rpcCall(url: string, method: string, params: unknown[] = []): Promise<unknown> {
    const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    })
    const j = (await res.json()) as { result?: unknown; error?: { message: string } }
    if (j.error) throw new Error(j.error.message)
    return j.result
}

async function waitFor(what: string, fn: () => Promise<boolean>, timeoutMs = 60_000) {
    const t0 = Date.now()
    while (Date.now() - t0 < timeoutMs) {
        try {
            if (await fn()) return
        } catch {}
        await new Promise((r) => setTimeout(r, 300))
    }
    throw new Error(`timed out waiting for ${what}`)
}

async function portInUse(url: string): Promise<boolean> {
    try {
        await fetch(url, { method: "POST", body: "{}", signal: AbortSignal.timeout(500) })
        return true
    } catch {
        return false
    }
}

function startDetached(cmd: string, args: string[], logFile: string, cwd: string): number {
    const out = openSync(logFile, "w")
    const child = spawn(cmd, args, { cwd, detached: true, stdio: ["ignore", out, out] })
    child.unref()
    if (!child.pid) throw new Error(`failed to start ${cmd}`)
    return child.pid
}

async function main() {
    const t0 = Date.now()
    mkdirSync(STATE_DIR, { recursive: true })
    for (const [name, url] of [["anvil", RPC_URL], ["alto", BUNDLER_URL]] as const) {
        if (await portInUse(url)) {
            throw new Error(`${name} port already in use (${url}). Run \`pnpm sim:down\` first or free the port.`)
        }
    }

    // 1. anvil
    const anvilLog = resolve(STATE_DIR, "anvil.log")
    const anvilPid = startDetached(
        foundryBin("anvil"),
        ["--chain-id", String(LOCAL_CHAIN_ID), "--block-time", "1", "--port", String(ANVIL_PORT), "--host", "127.0.0.1"],
        anvilLog,
        SIM_ROOT,
    )
    console.log(`anvil pid ${anvilPid} -> ${RPC_URL} (log ${anvilLog})`)
    await waitFor("anvil", async () => (await rpcCall(RPC_URL, "eth_chainId")) === `0x${LOCAL_CHAIN_ID.toString(16)}`)

    // 2. contracts (EntryPoint v0.8 + SimpleAccountFactory at canonical CREATE2 addresses, DemoUSD, paymaster)
    console.log("deploying contracts (forge script script/Deploy.s.sol)…")
    const forge = spawnSync(
        foundryBin("forge"),
        ["script", "script/Deploy.s.sol:Deploy", "--rpc-url", RPC_URL, "--broadcast", "--slow"],
        {
            cwd: CONTRACTS_DIR,
            encoding: "utf8",
            env: {
                ...process.env,
                DEPLOYER_PK: ANVIL_TEST_KEYS.deployer,
                SPONSOR_SIGNER_ADDRESS: privateKeyToAccount(ANVIL_TEST_KEYS.sponsorSigner).address,
                PAYMASTER_DEPOSIT_WEI: String(10n * 10n ** 18n),
            },
        },
    )
    if (forge.status !== 0) {
        console.error(forge.stdout, forge.stderr)
        process.kill(anvilPid)
        throw new Error("forge deploy failed")
    }
    const dep = JSON.parse(readFileSync(resolve(CONTRACTS_DIR, "deployments", `${LOCAL_CHAIN_ID}.json`), "utf8")) as Record<
        string,
        string
    >
    if (dep.entryPoint.toLowerCase() !== ENTRYPOINT_ADDRESS.toLowerCase()) throw new Error("EntryPoint address mismatch")

    // 3. Alto bundler
    const altoLog = resolve(STATE_DIR, "alto.log")
    const altoPid = startDetached(
        resolve(SIM_ROOT, "node_modules/.bin/alto"),
        [
            "--entrypoints", ENTRYPOINT_ADDRESS,
            "--rpc-url", RPC_URL,
            "--executor-private-keys", ANVIL_TEST_KEYS.bundlerExecutor,
            "--utility-private-key", ANVIL_TEST_KEYS.bundlerUtility,
            "--safe-mode", "false",
            "--port", String(ALTO_PORT),
            "--block-time", "1000",
            "--enable-debug-endpoints", "true",
            "--enable-cors", "true",
            "--log-level", "info",
        ],
        altoLog,
        SIM_ROOT,
    )
    console.log(`alto pid ${altoPid} -> ${BUNDLER_URL} (log ${altoLog})`)
    await waitFor(
        "alto",
        async () => {
            const eps = (await rpcCall(BUNDLER_URL, "eth_supportedEntryPoints")) as string[]
            return eps.some((e) => e.toLowerCase() === ENTRYPOINT_ADDRESS.toLowerCase())
        },
        90_000,
    )

    const state: SimState = {
        _warning:
            "TEST ONLY. Local anvil simulator state. Keys below are anvil's public default keys or throwaway generated keys; never use them with real funds or on any chain other than 31337.",
        running: true,
        startedAt: new Date().toISOString(),
        chainId: LOCAL_CHAIN_ID,
        rpcUrl: RPC_URL,
        bundlerUrl: BUNDLER_URL,
        confirmationsRequired: CONFIRMATIONS_REQUIRED[LOCAL_CHAIN_ID],
        entryPointVersion: "0.8",
        addresses: {
            entryPoint: dep.entryPoint as Address,
            senderCreator: dep.senderCreator as Address,
            simpleAccountFactory: dep.simpleAccountFactory as Address,
            demoUSD: dep.demoUSD as Address,
            paymaster: dep.paymaster as Address,
            sponsorSigner: dep.sponsorSigner as Address,
            deployer: dep.deployer as Address,
        },
        testKeys: { ...ANVIL_TEST_KEYS },
        pids: { anvil: anvilPid, alto: altoPid },
        logs: { anvil: anvilLog, alto: altoLog },
    }
    writeState(state)
    console.log(JSON.stringify(state.addresses, null, 2))
    console.log(`sim up in ${((Date.now() - t0) / 1000).toFixed(1)}s; state -> ${STATE_FILE}`)
}

main().catch((e) => {
    console.error(e instanceof Error ? e.message : e)
    process.exit(1)
})
