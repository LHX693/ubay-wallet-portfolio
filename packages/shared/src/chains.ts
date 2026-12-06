/**
 * Chain configuration. TESTNET ONLY: anything other than 31337 (local anvil) and 84532 (Base Sepolia)
 * is refused by `assertTestnet`.
 */
import type { Address } from './schemas.js';

/** EntryPoint v0.8 (same address on every chain, CREATE2). Override with ENTRYPOINT_ADDRESS. */
export const ENTRYPOINT_V08_ADDRESS = '0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108' as const satisfies Address;
/** EntryPoint v0.7 fallback (only if the simulator gate fails for v0.8). */
export const ENTRYPOINT_V07_ADDRESS = '0x0000000071727De22E5E9d8BAf0edAc6f37da032' as const satisfies Address;
export const DEFAULT_ENTRYPOINT_VERSION = '0.8' as const;
export type EntryPointVersion = '0.7' | '0.8';

/** Invoice defaults (seconds). */
export const INVOICE_TTL_DEFAULT_S = 900;
export const INVOICE_TTL_MIN_S = 60;
export const INVOICE_TTL_MAX_S = 3600;
export const INVOICE_GRACE_S = 120;
/** POST /invoices/:id/attempts is refused when fewer than this many seconds remain. */
export const ATTEMPT_MIN_REMAINING_S = 60;

export const TESTNET_CHAIN_IDS = [31337, 84532] as const;
export type TestnetChainId = (typeof TESTNET_CHAIN_IDS)[number];

export interface ChainConfig {
  id: TestnetChainId;
  name: string;
  shortName: string;
  /** Env var that holds the node RPC URL. */
  rpcEnvKey: 'LOCAL_RPC_URL' | 'BASE_SEPOLIA_RPC_URL';
  /** Used when the env var is unset (local only). */
  defaultRpcUrl: string | null;
  defaultBundlerUrl: string | null;
  /** Block explorer base URL, `null` when the chain has none (local anvil). */
  explorerBaseUrl: string | null;
  /** Required confirmations (depth = head - inclusionBlock + 1). Demo/testnet rule, not production finality. */
  confirmations: number;
  entryPoint: Address;
  entryPointVersion: EntryPointVersion;
  blockTimeSeconds: number;
}

export const CHAINS: Readonly<Record<TestnetChainId, ChainConfig>> = {
  31337: {
    id: 31337,
    name: 'Local Anvil',
    shortName: 'Anvil',
    rpcEnvKey: 'LOCAL_RPC_URL',
    defaultRpcUrl: 'http://127.0.0.1:8545',
    defaultBundlerUrl: 'http://127.0.0.1:4337',
    explorerBaseUrl: null,
    confirmations: 2,
    entryPoint: ENTRYPOINT_V08_ADDRESS,
    entryPointVersion: '0.8',
    blockTimeSeconds: 1,
  },
  84532: {
    id: 84532,
    name: 'Base Sepolia',
    shortName: 'Base Sepolia',
    rpcEnvKey: 'BASE_SEPOLIA_RPC_URL',
    defaultRpcUrl: null,
    defaultBundlerUrl: null,
    explorerBaseUrl: 'https://sepolia.basescan.org',
    confirmations: 5,
    entryPoint: ENTRYPOINT_V08_ADDRESS,
    entryPointVersion: '0.8',
    blockTimeSeconds: 2,
  },
};

export class NotTestnetError extends Error {
  readonly chainId: unknown;
  constructor(chainId: unknown) {
    super(`Ubay Wallet is testnet-only: chainId ${String(chainId)} is not allowed (allowed: ${TESTNET_CHAIN_IDS.join(', ')})`);
    this.name = 'NotTestnetError';
    this.chainId = chainId;
  }
}

export function isTestnetChainId(chainId: unknown): chainId is TestnetChainId {
  return typeof chainId === 'number' && (TESTNET_CHAIN_IDS as readonly number[]).includes(chainId);
}

/** Throws `NotTestnetError` for anything except 31337 / 84532. Accepts numeric strings (e.g. from env). */
export function assertTestnet(chainId: unknown): asserts chainId is TestnetChainId {
  if (!isTestnetChainId(chainId)) throw new NotTestnetError(chainId);
}

/** Parse a chain id from env/string and assert it is a testnet. */
export function parseTestnetChainId(raw: string | number | undefined | null): TestnetChainId {
  const n = typeof raw === 'number' ? raw : raw != null && /^[0-9]+$/.test(raw.trim()) ? Number(raw.trim()) : NaN;
  assertTestnet(n);
  return n;
}

export interface ChainConfigOverrides {
  entryPoint?: Address | undefined;
  entryPointVersion?: EntryPointVersion | undefined;
  confirmations?: number | undefined;
}

/** Chain config for a testnet chain id (throws for anything else), with optional overrides (e.g. from env). */
export function getChainConfig(chainId: number, overrides: ChainConfigOverrides = {}): ChainConfig {
  assertTestnet(chainId);
  const base = CHAINS[chainId];
  const confirmations = overrides.confirmations ?? base.confirmations;
  if (!Number.isInteger(confirmations) || confirmations < 1) throw new RangeError(`Invalid confirmations: ${confirmations}`);
  return {
    ...base,
    entryPoint: overrides.entryPoint ?? base.entryPoint,
    entryPointVersion: overrides.entryPointVersion ?? base.entryPointVersion,
    confirmations,
  };
}

/** Reads ENTRYPOINT_ADDRESS / ENTRYPOINT_VERSION / CONFIRMATIONS from an env-like record. */
export function chainConfigFromEnv(chainId: number, env: Record<string, string | undefined>): ChainConfig {
  const ep = env.ENTRYPOINT_ADDRESS?.trim();
  const ver = env.ENTRYPOINT_VERSION?.trim();
  const conf = env.CONFIRMATIONS?.trim();
  if (ep && !/^0x[0-9a-fA-F]{40}$/.test(ep)) throw new Error(`Invalid ENTRYPOINT_ADDRESS: ${ep}`);
  if (ver && ver !== '0.7' && ver !== '0.8') throw new Error(`Invalid ENTRYPOINT_VERSION: ${ver}`);
  return getChainConfig(chainId, {
    entryPoint: ep ? (ep as Address) : undefined,
    entryPointVersion: ver ? (ver as EntryPointVersion) : undefined,
    confirmations: conf ? Number(conf) : undefined,
  });
}

export type ExplorerTarget = { tx: string } | { address: string } | { block: number | bigint } | { token: string };

/** Explorer link for Base Sepolia, `null` on the local chain (no explorer). */
export function explorerUrl(chainId: number, target: ExplorerTarget): string | null {
  assertTestnet(chainId);
  const base = CHAINS[chainId].explorerBaseUrl;
  if (!base) return null;
  if ('tx' in target) return `${base}/tx/${target.tx}`;
  if ('address' in target) return `${base}/address/${target.address}`;
  if ('token' in target) return `${base}/token/${target.token}`;
  return `${base}/block/${target.block.toString()}`;
}
