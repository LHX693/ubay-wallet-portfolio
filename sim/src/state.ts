import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import type { Address, Hex } from "viem"

export const SIM_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")
export const REPO_ROOT = resolve(SIM_ROOT, "..")
export const CONTRACTS_DIR = resolve(REPO_ROOT, "contracts")
export const STATE_DIR = resolve(SIM_ROOT, ".state")
export const STATE_FILE = resolve(STATE_DIR, "sim.json")

export type SimState = {
    _warning: string
    running: boolean
    startedAt: string
    chainId: number
    rpcUrl: string
    bundlerUrl: string
    confirmationsRequired: number
    entryPointVersion: "0.8"
    addresses: {
        entryPoint: Address
        senderCreator: Address
        simpleAccountFactory: Address
        demoUSD: Address
        paymaster: Address
        sponsorSigner: Address
        deployer: Address
    }
    /** TEST ONLY — anvil default keys and locally generated throwaway keys. Never use with real funds. */
    testKeys: {
        deployer: Hex
        bundlerExecutor: Hex
        bundlerUtility: Hex
        sponsorSigner: Hex
        buyerOwner?: Hex
    }
    buyer?: { owner: Address; account: Address; fundedAt?: string }
    pids: { anvil?: number; alto?: number }
    logs: { anvil: string; alto: string }
}

export function readState(): SimState {
    if (!existsSync(STATE_FILE)) throw new Error(`No sim state at ${STATE_FILE}. Run \`pnpm sim:up\` first.`)
    return JSON.parse(readFileSync(STATE_FILE, "utf8")) as SimState
}

export function writeState(state: SimState): void {
    mkdirSync(dirname(STATE_FILE), { recursive: true })
    writeFileSync(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`)
}

export function updateState(patch: (s: SimState) => void): SimState {
    const s = readState()
    patch(s)
    writeState(s)
    return s
}
