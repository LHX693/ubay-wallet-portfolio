import type { Address, Hex } from "viem"

/**
 * TEST ONLY. These are anvil's default, publicly known development keys
 * (mnemonic "test test test test test test test test test test test junk").
 * They must never hold real funds and are only ever used against chainId 31337.
 */
export const ANVIL_TEST_KEYS = {
    /** #0 — contract deployer, DemoUSD owner, paymaster owner */
    deployer: "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
    /** #1 — Alto executor (submits handleOps) */
    bundlerExecutor: "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
    /** #2 — Alto utility wallet (deploys Alto's simulation contracts, refills executors) */
    bundlerUtility: "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
    /** #3 — VerifyingPaymaster signer (what services/api uses as SPONSOR_SIGNER_PK in sim) */
    sponsorSigner: "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
} as const satisfies Record<string, Hex>

export const LOCAL_CHAIN_ID = 31337
export const BASE_SEPOLIA_CHAIN_ID = 84532
export const ALLOWED_CHAIN_IDS = [LOCAL_CHAIN_ID, BASE_SEPOLIA_CHAIN_ID] as const

export const ANVIL_PORT = 8545
export const ALTO_PORT = 4337

export const ENTRYPOINT_VERSION = "0.8" as const
export const ENTRYPOINT_ADDRESS: Address = "0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108"
export const SIMPLE_ACCOUNT_FACTORY: Address = "0x13E9ed32155810FDbd067D4522C492D6f68E5944"

export const CONFIRMATIONS_REQUIRED: Record<number, number> = {
    [LOCAL_CHAIN_ID]: 2,
    [BASE_SEPOLIA_CHAIN_ID]: 5,
}

export const DEMOUSD_DECIMALS = 6
export const BUYER_FUNDING = 100_000_000n // 100 DEMOUSD
export const DEMO_PAYMENT = 10_000_000n // 10 DEMOUSD

/** Default paymaster gas limits used by the local signer (VerifyingPaymaster has no postOp). */
export const PAYMASTER_VERIFICATION_GAS_LIMIT = 100_000n
export const PAYMASTER_POST_OP_GAS_LIMIT = 0n
