import { encodeFunctionData, erc20Abi, parseAbi, type Hex } from 'viem';
import {
  FixedClock,
  createUbayClient,
  type Attempt,
  type CreateInvoiceResponse,
  type SignedUserOperation,
  type SponsorResponse,
  type UbayClient,
} from '@ubay/shared';
import { buildApp, computeUserOpHash, type MockScenario, type MockStore } from '../src/index.js';
import type { FastifyInstance } from 'fastify';

export const BUYER = '0x7a3f00000000000000000000000000000000c921' as const;
export const MERCHANT_KEY = 'demo_merchant_key';
export const T0 = 1_765_000_000;

const simpleAccountAbi = parseAbi(['function execute(address dest, uint256 value, bytes func)']);

export interface Ctx {
  app: FastifyInstance;
  store: MockStore;
  clock: FixedClock;
  baseUrl: string;
  merchant: UbayClient;
  buyer: (inv: CreateInvoiceResponse, headers?: Record<string, string>) => UbayClient;
  close: () => Promise<void>;
}

export async function setup(
  opts: { scenario?: MockScenario; chainId?: 31337 | 84532; seed?: 'demo'; seedBuyer?: `0x${string}`; now?: number } = {},
): Promise<Ctx> {
  const clock = new FixedClock(opts.now ?? T0);
  const { app, store } = await buildApp({
    chainId: opts.chainId ?? 31337,
    walletBaseUrl: 'http://localhost:5173',
    merchantApiKey: MERCHANT_KEY,
    merchantName: 'Demo Shop',
    defaultScenario: opts.scenario ?? 'happy',
    clock,
    verifyUserOpHash: true,
    corsOrigins: ['http://localhost:5173', 'http://localhost:5174'],
    blockMs: 0,
    seed: opts.seed,
    seedBuyer: opts.seedBuyer,
  });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const addr = app.server.address();
  if (!addr || typeof addr === 'string') throw new Error('no address');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    app,
    store,
    clock,
    baseUrl,
    merchant: createUbayClient({ baseUrl, auth: MERCHANT_KEY }),
    buyer: (inv, headers) => createUbayClient({ baseUrl, auth: inv.checkoutToken, ...(headers ? { headers } : {}) }),
    close: () => app.close(),
  };
}

export function paymentCallData(inv: CreateInvoiceResponse, amount = BigInt(inv.amount)): Hex {
  const transfer = encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [inv.receivingAddress, amount] });
  return encodeFunctionData({ abi: simpleAccountAbi, functionName: 'execute', args: [inv.token.address, 0n, transfer] });
}

const GAS = {
  callGasLimit: '0x186a0',
  verificationGasLimit: '0x186a0',
  preVerificationGas: '0xc350',
  maxFeePerGas: '0x3b9aca00',
  maxPriorityFeePerGas: '0x3b9aca00',
} as const;

export function signedOp(inv: CreateInvoiceResponse, sp: SponsorResponse, callData = paymentCallData(inv)): SignedUserOperation {
  return {
    sender: BUYER,
    nonce: '0x0',
    callData,
    ...GAS,
    paymaster: sp.paymaster,
    paymasterVerificationGasLimit: sp.paymasterVerificationGasLimit,
    paymasterPostOpGasLimit: sp.paymasterPostOpGasLimit,
    paymasterData: sp.paymasterData,
    signature: `0x${'11'.repeat(65)}`,
  };
}

export function sponsorBody(inv: CreateInvoiceResponse, att: Attempt, mode: 'stub' | 'final', callData = paymentCallData(inv)) {
  return {
    invoiceId: inv.id,
    attemptId: att.id,
    mode,
    entryPoint: att.entryPoint,
    chainId: inv.chainId,
    userOperation: { sender: BUYER, nonce: '0x0', callData, ...GAS },
  } as const;
}

/** Wallet flow up to and including submit. Returns the attempt after submit. */
export async function payFlow(ctx: Ctx, inv: CreateInvoiceResponse, buyer: UbayClient): Promise<Attempt> {
  const { attempt } = await buyer.startAttempt(inv.id, { sender: BUYER, chainId: inv.chainId });
  await buyer.sponsor(sponsorBody(inv, attempt, 'stub'));
  const sp = await buyer.sponsor(sponsorBody(inv, attempt, 'final'));
  const op = signedOp(inv, sp);
  const userOpHash = computeUserOpHash(op, ctx.store.chain);
  const signed = await buyer.patchAttempt(attempt.id, { event: 'signed', userOp: op, userOpHash });
  if (signed.state !== 'SIGNED') throw new Error(`expected SIGNED, got ${signed.state}`);
  const sub = await buyer.submitAttempt(attempt.id);
  if (sub.state !== 'SUBMITTED') throw new Error(`expected SUBMITTED, got ${sub.state}`);
  return buyer.getAttempt(attempt.id);
}

export async function mine(ctx: Ctx, blocks = 1): Promise<void> {
  const res = await fetch(`${ctx.baseUrl}/__mock/mine`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ blocks }),
  });
  if (!res.ok) throw new Error(`mine failed ${res.status}`);
}

export async function createInvoice(ctx: Ctx, scenario?: MockScenario, extra: { ttlSeconds?: number } = {}): Promise<CreateInvoiceResponse> {
  return ctx.merchant.createInvoice(
    { externalRef: `order-${Math.random().toString(36).slice(2)}`, description: 'Golden Badge', amount: '10000000', buyerAddress: BUYER, ...extra },
    scenario ? { headers: { 'x-mock-scenario': scenario } } : undefined,
  );
}
