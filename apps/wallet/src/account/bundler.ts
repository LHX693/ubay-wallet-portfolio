/**
 * Minimal bundler JSON-RPC client used ONLY for gas estimation and fee quotes.
 * Submission is never done from the browser (the API relays the signed op).
 *
 * Local: Alto at http://localhost:4337 (no key). Testnet: `${VITE_API_URL}/bundler`, a proxy route
 * the backend must expose so no provider API key ships in this bundle.
 */
import type { Address } from 'viem';
import type { UserOpJson } from '../api/client';

export interface GasEstimate {
  callGasLimit: bigint;
  verificationGasLimit: bigint;
  preVerificationGas: bigint;
  paymasterVerificationGasLimit?: bigint;
  paymasterPostOpGasLimit?: bigint;
}

export interface FeeQuote {
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
}

async function rpc<T>(url: string, method: string, params: unknown[], timeoutMs = 6000): Promise<T> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: ctrl.signal,
    });
    const json = (await res.json()) as { result?: T; error?: { code: number; message: string } };
    if (json.error) throw new Error(`${method}: ${json.error.message}`);
    if (json.result === undefined) throw new Error(`${method}: empty result`);
    return json.result;
  } finally {
    clearTimeout(t);
  }
}

const big = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? BigInt(v) : undefined);

export function createBundlerEstimator(url: string, entryPoint: Address) {
  return {
    async estimate(op: UserOpJson): Promise<GasEstimate | null> {
      try {
        const r = await rpc<Record<string, string>>(url, 'eth_estimateUserOperationGas', [op, entryPoint]);
        const callGasLimit = big(r.callGasLimit);
        const verificationGasLimit = big(r.verificationGasLimit);
        const preVerificationGas = big(r.preVerificationGas);
        if (callGasLimit === undefined || verificationGasLimit === undefined || preVerificationGas === undefined) return null;
        return {
          callGasLimit,
          verificationGasLimit,
          preVerificationGas,
          paymasterVerificationGasLimit: big(r.paymasterVerificationGasLimit),
          paymasterPostOpGasLimit: big(r.paymasterPostOpGasLimit),
        };
      } catch {
        return null;
      }
    },
    async fees(): Promise<FeeQuote | null> {
      try {
        const r = await rpc<{ fast?: { maxFeePerGas: string; maxPriorityFeePerGas: string } }>(
          url,
          'pimlico_getUserOperationGasPrice',
          [],
        );
        if (!r.fast) return null;
        return { maxFeePerGas: BigInt(r.fast.maxFeePerGas), maxPriorityFeePerGas: BigInt(r.fast.maxPriorityFeePerGas) };
      } catch {
        return null;
      }
    },
  };
}

export type BundlerEstimator = ReturnType<typeof createBundlerEstimator>;
