/**
 * "chain" mode (MOCK_CHAIN=sim): the mock API runs against the local simulator (anvil :8545 + Alto :4337,
 * addresses from sim/.state/sim.json). Still a DEMO STAND-IN for the user's services/api + services/worker:
 * in-memory state, a minimal policy, and a single-process poller instead of the leased worker loops.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createPublicClient,
  decodeEventLog,
  http,
  parseAbi,
  toHex,
  type Hex,
  type PublicClient,
} from 'viem';
import { toBaseUnits, type Address, type Hash, type SignedUserOperation } from '@ubay/shared';
import type { BundlerRelay, BundlerSendResult, ChainTransferLog, MockStore, PaymasterFieldsHex, PaymasterProvider } from './store.js';

export interface SimStateFile {
  running?: boolean;
  chainId: number;
  rpcUrl: string;
  bundlerUrl: string;
  confirmationsRequired?: number;
  addresses: { entryPoint: Address; demoUSD: Address; paymaster: Address; simpleAccountFactory?: Address };
  testKeys: { sponsorSigner: Hex };
}

export interface ChainModeConfig {
  rpcUrl: string;
  bundlerUrl: string;
  chainId: number;
  entryPoint: Address;
  token: Address;
  paymaster: Address;
  /** TEST-ONLY sponsor signer key (from sim.json or SPONSOR_SIGNER_PK). */
  sponsorSignerPk: Hex;
  confirmations: number;
  pollMs: number;
  /** Module specifier of the sim paymaster signer. */
  signerModule: string;
}

const HERE = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_SIM_STATE_FILE = resolve(HERE, '../../../sim/.state/sim.json');

export function chainModeFromEnv(env: Record<string, string | undefined>): ChainModeConfig {
  const file = env.SIM_STATE_FILE || DEFAULT_SIM_STATE_FILE;
  if (!existsSync(file)) throw new Error(`MOCK_CHAIN=sim needs ${file}. Run \`pnpm --dir sim sim:up\` first.`);
  const st = JSON.parse(readFileSync(file, 'utf8')) as SimStateFile;
  if (st.chainId !== 31337) throw new Error(`MOCK_CHAIN=sim only supports the local chain 31337 (sim.json says ${st.chainId})`);
  return {
    rpcUrl: env.LOCAL_RPC_URL || st.rpcUrl,
    bundlerUrl: env.BUNDLER_RPC_URL || st.bundlerUrl,
    chainId: st.chainId,
    entryPoint: st.addresses.entryPoint,
    token: st.addresses.demoUSD,
    paymaster: st.addresses.paymaster,
    sponsorSignerPk: (env.SPONSOR_SIGNER_PK as Hex | undefined) || st.testKeys.sponsorSigner,
    confirmations: Number(env.CONFIRMATIONS || st.confirmationsRequired || 2),
    pollMs: Number(env.MOCK_POLL_MS || 1000),
    signerModule: env.MOCK_SIGNER_MODULE || '@ubay/sim/paymasterSigner',
  };
}

// ---------------------------------------------------------------------------
// JSON-RPC
// ---------------------------------------------------------------------------

export class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly data?: unknown,
  ) {
    super(message);
  }
}

let rpcId = 1;
export async function rpc<T>(url: string, method: string, params: unknown[], timeoutMs = 10_000): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: rpcId++, method, params }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const body = (await res.json()) as { result?: T; error?: { code: number; message: string; data?: unknown } };
  if (body.error) throw new RpcError(body.error.code, body.error.message, body.error.data);
  return body.result as T;
}

// ---------------------------------------------------------------------------
// paymaster signer + bundler relay
// ---------------------------------------------------------------------------

interface SimSignerModule {
  signPaymasterData(args: {
    userOperation: Record<string, unknown>;
    paymaster: Address;
    chainId: number;
    signer: Hex;
    validUntil?: number;
    validAfter?: number;
  }): Promise<{ paymaster: Address; paymasterData: Hex; paymasterVerificationGasLimit: bigint; paymasterPostOpGasLimit: bigint }>;
  getPaymasterStubData(paymaster: Address): {
    paymaster: Address;
    paymasterData: Hex;
    paymasterVerificationGasLimit: bigint;
    paymasterPostOpGasLimit: bigint;
  };
}

const toHexFields = (f: { paymaster: Address; paymasterData: Hex; paymasterVerificationGasLimit: bigint; paymasterPostOpGasLimit: bigint }): PaymasterFieldsHex => ({
  paymaster: f.paymaster,
  paymasterData: f.paymasterData,
  paymasterVerificationGasLimit: toHex(f.paymasterVerificationGasLimit),
  paymasterPostOpGasLimit: toHex(f.paymasterPostOpGasLimit),
});

export async function createSimPaymaster(cfg: ChainModeConfig): Promise<PaymasterProvider> {
  const spec = cfg.signerModule;
  const mod = (await import(spec)) as SimSignerModule;
  return {
    address: cfg.paymaster,
    stub: () => toHexFields(mod.getPaymasterStubData(cfg.paymaster)),
    async sign(op, window) {
      const f = await mod.signPaymasterData({
        userOperation: {
          sender: op.sender,
          nonce: BigInt(op.nonce),
          factory: op.factory ?? null,
          factoryData: op.factoryData ?? null,
          callData: op.callData,
          callGasLimit: BigInt(op.callGasLimit),
          verificationGasLimit: BigInt(op.verificationGasLimit),
          preVerificationGas: BigInt(op.preVerificationGas),
          maxFeePerGas: BigInt(op.maxFeePerGas),
          maxPriorityFeePerGas: BigInt(op.maxPriorityFeePerGas),
        },
        paymaster: cfg.paymaster,
        chainId: cfg.chainId,
        signer: cfg.sponsorSignerPk,
        validUntil: window.validUntil,
        validAfter: window.validAfter,
      });
      return toHexFields(f);
    },
  };
}

/** Strip null factory fields: Alto expects them absent for deployed accounts. */
export function toRpcUserOp(op: SignedUserOperation): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(op)) if (v !== null && v !== undefined) out[k] = v as string;
  return out;
}

export function createAltoRelay(bundlerUrl: string, timeoutMs = 15_000): BundlerRelay {
  return {
    async send(op, entryPoint): Promise<BundlerSendResult> {
      try {
        const h = await rpc<Hash>(bundlerUrl, 'eth_sendUserOperation', [toRpcUserOp(op), entryPoint], timeoutMs);
        return { kind: 'accepted', userOpHash: h };
      } catch (e) {
        if (e instanceof RpcError) return { kind: 'rejected', code: e.code, message: e.message };
        return { kind: 'timeout', message: (e as Error).message };
      }
    },
  };
}

/** Methods the wallet may call through the /bundler proxy. eth_sendUserOperation is NOT allowed: the server relays. */
export const BUNDLER_PROXY_METHODS = new Set([
  'eth_chainId',
  'eth_supportedEntryPoints',
  'eth_estimateUserOperationGas',
  'eth_getUserOperationReceipt',
  'eth_getUserOperationByHash',
  'eth_maxPriorityFeePerGas',
  'pimlico_getUserOperationGasPrice',
]);

// ---------------------------------------------------------------------------
// poller (stand-in for services/worker's reconciler)
// ---------------------------------------------------------------------------

const userOpEventAbi = parseAbi([
  'event UserOperationEvent(bytes32 indexed userOpHash, address indexed sender, address indexed paymaster, uint256 nonce, bool success, uint256 actualGasCost, uint256 actualGasUsed)',
]);
const transferAbi = parseAbi(['event Transfer(address indexed from, address indexed to, uint256 value)']);
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

interface UserOpReceipt {
  success: boolean;
  receipt: { transactionHash: Hash; blockHash: Hash; blockNumber: Hex };
}

export class ChainPoller {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  readonly client: PublicClient;
  lastError: string | null = null;

  constructor(
    private readonly store: MockStore,
    private readonly cfg: ChainModeConfig,
  ) {
    this.client = createPublicClient({ transport: http(cfg.rpcUrl) });
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), this.cfg.pollMs);
    this.timer.unref();
    void this.tick();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const head = await this.client.getBlock({ blockTag: 'latest' });
      this.store.setChainHead({ number: Number(head.number), hash: head.hash, timestamp: Number(head.timestamp) });
      for (const att of this.store.chainTrackedAttempts()) {
        await this.check(att.id, Number(head.number));
      }
      this.lastError = null;
    } catch (e) {
      this.lastError = (e as Error).message;
    } finally {
      this.running = false;
    }
  }

  private async check(attemptId: string, head: number): Promise<void> {
    const att = this.store.getAttemptRec(attemptId);
    const hash = att.userOpHash;
    if (!hash) return;
    const r = await rpc<UserOpReceipt | null>(this.cfg.bundlerUrl, 'eth_getUserOperationReceipt', [hash]);
    if (!r) {
      if (att.includedBlockNumber !== null) this.store.markReorged(att, 'BUNDLER_RECEIPT_MISSING');
      return;
    }
    // Verify on the node: Alto can serve a stale receipt after a reorg.
    const txHash = r.receipt.transactionHash;
    let txr;
    try {
      txr = await this.client.getTransactionReceipt({ hash: txHash });
    } catch {
      if (att.includedBlockNumber !== null) this.store.markReorged(att, 'NODE_RECEIPT_MISSING');
      return;
    }
    let success: boolean | null = null;
    let eventIndex = -1;
    for (const [i, log] of txr.logs.entries()) {
      if (log.address.toLowerCase() !== this.cfg.entryPoint.toLowerCase()) continue;
      try {
        const ev = decodeEventLog({ abi: userOpEventAbi, data: log.data, topics: log.topics });
        if (ev.args.userOpHash.toLowerCase() === hash.toLowerCase() && ev.args.sender.toLowerCase() === att.sender) {
          success = ev.args.success;
          eventIndex = i;
          break;
        }
      } catch {
        /* other EntryPoint events */
      }
    }
    if (success === null) return; // no matching UserOperationEvent: not proof of anything
    const blockNumber = Number(txr.blockNumber);
    this.store.markIncluded(att, { success, txHash, blockNumber, blockHash: txr.blockHash });

    const depth = head - blockNumber + 1;
    if (depth < this.cfg.confirmations) return;
    const canonical = await this.client.getBlock({ blockNumber: txr.blockNumber });
    if (canonical.hash !== txr.blockHash) {
      this.store.markReorged(att, 'BLOCK_HASH_CHANGED');
      return;
    }
    // This op's logs: those before its UserOperationEvent and after the previous EntryPoint event.
    let start = 0;
    for (let i = eventIndex - 1; i >= 0; i--) {
      const l = txr.logs[i]!;
      if (l.address.toLowerCase() === this.cfg.entryPoint.toLowerCase()) {
        start = i + 1;
        break;
      }
    }
    const transfers: ChainTransferLog[] = [];
    if (success) {
      for (const log of txr.logs.slice(start, eventIndex)) {
        if (log.topics[0] !== TRANSFER_TOPIC || log.topics.length !== 3) continue;
        const ev = decodeEventLog({ abi: transferAbi, data: log.data, topics: log.topics });
        transfers.push({
          token: log.address.toLowerCase() as Address,
          from: ev.args.from.toLowerCase() as Address,
          to: ev.args.to.toLowerCase() as Address,
          amount: toBaseUnits(ev.args.value),
          logIndex: Number(log.logIndex),
        });
      }
    }
    this.store.finalizeFromChain(att, {
      txHash,
      blockNumber,
      blockHash: txr.blockHash,
      blockTimestamp: Number(canonical.timestamp),
      transfers,
    });
  }
}
