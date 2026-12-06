/**
 * Chain + contract configuration for Ubay Wallet. TESTNET ONLY.
 *
 * Every address used by components comes from here (never hard-coded in a component).
 * Sources, in order: VITE_* overrides → sim state (local) → known defaults.
 * If DEMOUSD is not configured, `token.address` is null and balances fall back to
 * clearly labelled mock values.
 */
import { getAddress, isAddress, type Address, type Chain } from 'viem';
import { anvil, baseSepolia } from 'viem/chains';

export type ChainKey = 'local' | 'baseSepolia';

/** ERC-4337 EntryPoint v0.8 canonical address (default; override via env/sim state). */
export const ENTRYPOINT_V08_DEFAULT: Address = '0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108';
/** permissionless' default SimpleAccountFactory for EntryPoint v0.8. */
export const SIMPLE_ACCOUNT_FACTORY_V08_DEFAULT: Address = '0x13E9ed32155810FDbd067D4522C492D6f68E5944';

export interface WalletConfig {
  chainKey: ChainKey;
  chain: Chain;
  chainId: number;
  networkName: string;
  rpcUrl: string;
  bundlerUrl: string;
  apiUrl: string;
  entryPoint: { address: Address; version: '0.8' };
  simpleAccountFactory: Address;
  paymaster: Address | null;
  token: { address: Address | null; symbol: 'DEMOUSD'; decimals: number };
  explorer: { name: string; txUrl: (h: string) => string; userOpUrl: (h: string) => string; addressUrl: (a: string) => string } | null;
  /** True when DEMOUSD/chain addresses came from nowhere: show "mock" labels. */
  isMock: boolean;
  sources: string[];
}

type Json = Record<string, unknown>;

function asObj(v: unknown): Json | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : null;
}

/** Find the first address-valued property matching one of the keys (case-insensitive, nested 1–2 levels). */
export function pickAddress(state: unknown, keys: string[]): Address | null {
  const want = keys.map((k) => k.toLowerCase());
  const seen = new Set<unknown>();
  const visit = (v: unknown, depth: number): Address | null => {
    const o = asObj(v);
    if (!o || seen.has(o) || depth > 3) return null;
    seen.add(o);
    for (const [k, val] of Object.entries(o)) {
      if (want.includes(k.toLowerCase())) {
        if (typeof val === 'string' && isAddress(val)) return getAddress(val);
        const inner = asObj(val);
        if (inner && typeof inner.address === 'string' && isAddress(inner.address)) return getAddress(inner.address);
      }
    }
    for (const val of Object.values(o)) {
      const r = visit(val, depth + 1);
      if (r) return r;
    }
    return null;
  };
  return visit(state, 0);
}

function pickString(state: unknown, keys: string[]): string | null {
  const o = asObj(state);
  if (!o) return null;
  const want = keys.map((k) => k.toLowerCase());
  for (const [k, v] of Object.entries(o)) {
    if (want.includes(k.toLowerCase()) && typeof v === 'string') return v;
  }
  for (const v of Object.values(o)) {
    const inner = asObj(v);
    if (inner) {
      const r = pickString(inner, keys);
      if (r) return r;
    }
  }
  return null;
}

function envAddress(v: string | undefined): Address | null {
  return v && isAddress(v) ? getAddress(v) : null;
}

export interface BuildConfigInput {
  env: Partial<ImportMetaEnv>;
  simState: unknown;
}

export function buildConfig({ env, simState }: BuildConfigInput): WalletConfig {
  const chainKey: ChainKey =
    env.VITE_CHAIN === 'baseSepolia' || env.VITE_CHAIN_ID === '84532' ? 'baseSepolia' : 'local';
  const sources: string[] = [];
  const sim = chainKey === 'local' ? simState : null;
  if (sim) sources.push('sim state');

  const chain = chainKey === 'baseSepolia' ? baseSepolia : anvil;
  const rpcUrl =
    env.VITE_RPC_URL ||
    pickString(sim, ['rpcUrl', 'rpc', 'anvilUrl']) ||
    (chainKey === 'baseSepolia' ? 'https://sepolia.base.org' : 'http://127.0.0.1:8545');
  const apiUrl = (env.VITE_API_URL || 'http://localhost:8787').replace(/\/+$/, '');
  // Bundler is used ONLY for gas estimation/fee quotes (submission is relayed by the API).
  // Local: Alto directly (no key). Testnet: the backend proxy `${API}/bundler` so no provider key
  // ever ships in this bundle.
  const bundlerUrl =
    env.VITE_BUNDLER_URL ||
    pickString(sim, ['bundlerUrl', 'bundler', 'altoUrl']) ||
    (chainKey === 'local' ? 'http://localhost:4337' : `${apiUrl}/bundler`);

  const tokenAddress =
    envAddress(env.VITE_DEMOUSD_ADDRESS) ?? pickAddress(sim, ['demoUsd', 'demousd', 'DemoUSD', 'token', 'tokenAddress']);
  const entryPoint =
    envAddress(env.VITE_ENTRYPOINT_ADDRESS) ?? pickAddress(sim, ['entryPoint', 'entryPointAddress']) ?? ENTRYPOINT_V08_DEFAULT;
  const factory =
    envAddress(env.VITE_SIMPLE_ACCOUNT_FACTORY) ??
    pickAddress(sim, ['simpleAccountFactory', 'accountFactory', 'factory']) ??
    SIMPLE_ACCOUNT_FACTORY_V08_DEFAULT;
  const paymaster = envAddress(env.VITE_PAYMASTER_ADDRESS) ?? pickAddress(sim, ['paymaster', 'verifyingPaymaster']);
  if (env.VITE_DEMOUSD_ADDRESS) sources.push('env');

  const explorer =
    chainKey === 'baseSepolia'
      ? {
          name: 'BaseScan',
          txUrl: (h: string) => `https://sepolia.basescan.org/tx/${h}`,
          userOpUrl: (h: string) => `https://jiffyscan.xyz/userOpHash/${h}?network=base-sepolia`,
          addressUrl: (a: string) => `https://sepolia.basescan.org/address/${a}`,
        }
      : null;

  return {
    chainKey,
    chain,
    chainId: chain.id,
    networkName: chainKey === 'baseSepolia' ? 'Base Sepolia' : 'Local Anvil',
    rpcUrl,
    bundlerUrl,
    apiUrl,
    entryPoint: { address: entryPoint, version: '0.8' },
    simpleAccountFactory: factory,
    paymaster,
    token: { address: tokenAddress, symbol: 'DEMOUSD', decimals: 6 },
    explorer,
    isMock: tokenAddress === null,
    sources,
  };
}

function readSimState(): unknown {
  try {
    return typeof __UBAY_SIM_STATE__ === 'undefined' ? null : __UBAY_SIM_STATE__;
  } catch {
    return null;
  }
}

export const config: WalletConfig = buildConfig({ env: import.meta.env, simState: readSimState() });
