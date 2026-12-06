import { parseTestnetChainId, type Address, type Clock } from '@ubay/shared';
import { parseMockScenario } from './scenarios.js';
import type { BuildAppOptions } from './app.js';
import { chainModeFromEnv } from './chain.js';
import { parseSeedName } from './seed.js';

/** System clock plus an adjustable offset (POST /__mock/time) so expiry/late paths can be exercised from a UI. */
export class OffsetClock implements Clock {
  offsetSeconds = 0;
  nowSeconds(): number {
    return Math.floor(Date.now() / 1000) + this.offsetSeconds;
  }
  advance(seconds: number): void {
    this.offsetSeconds += seconds;
  }
}

const DEFAULT_CORS = ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:5174', 'http://127.0.0.1:5174'];

function addr(v: string | undefined, name: string): Address | undefined {
  if (!v) return undefined;
  if (!/^0x[0-9a-fA-F]{40}$/.test(v)) throw new Error(`${name} must be a 0x address`);
  return v as Address;
}

export interface MockServerConfig extends BuildAppOptions {
  host: string;
  port: number;
}

export function configFromEnv(env: Record<string, string | undefined> = process.env): MockServerConfig {
  const mode = env.MOCK_CHAIN?.trim();
  if (mode && mode !== 'sim') throw new Error(`MOCK_CHAIN must be unset or "sim" (got ${JSON.stringify(mode)})`);
  const chain = mode === 'sim' ? chainModeFromEnv(env) : undefined;
  const seed = parseSeedName(env.MOCK_SEED);
  if (seed && chain) throw new Error('MOCK_SEED=demo is timer-mode only: chain-mode invoices must be real on-chain (unset MOCK_SEED or MOCK_CHAIN)');
  return {
    chain,
    host: env.API_HOST || '127.0.0.1',
    port: Number(env.API_PORT || 8787),
    chainId: chain ? 31337 : parseTestnetChainId(env.MOCK_CHAIN_ID || env.CHAIN_ID || '31337'),
    confirmations: env.CONFIRMATIONS ? Number(env.CONFIRMATIONS) : undefined,
    entryPoint: addr(env.ENTRYPOINT_ADDRESS, 'ENTRYPOINT_ADDRESS'),
    tokenAddress: addr(env.DEMOUSD_ADDRESS, 'DEMOUSD_ADDRESS'),
    paymasterAddress: addr(env.PAYMASTER_ADDRESS, 'PAYMASTER_ADDRESS'),
    walletBaseUrl: env.WALLET_BASE_URL || 'http://localhost:5173',
    merchantApiKey: env.MERCHANT_API_KEY || 'demo_merchant_key',
    merchantName: 'Demo Shop',
    defaultScenario: parseMockScenario(env.MOCK_SCENARIO, 'happy'),
    clock: new OffsetClock(),
    verifyUserOpHash: env.MOCK_VERIFY_USEROP_HASH !== '0',
    corsOrigins: env.CORS_ORIGINS ? env.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean) : DEFAULT_CORS,
    blockMs: chain ? 0 : Number(env.MOCK_BLOCK_MS ?? 1000),
    logger: env.MOCK_LOG === '1',
    seed,
    seedBuyer: addr(env.MOCK_SEED_BUYER, 'MOCK_SEED_BUYER'),
  };
}
