/**
 * End-to-end smoke test of MOCK_CHAIN=sim (TEST ONLY, local chain 31337):
 *   POST /invoices → POST attempts → /sponsor stub → /bundler estimate → /sponsor final (real paymaster signature)
 *   → sign locally → PATCH signed → POST submit (real eth_sendUserOperation on Alto) → poller → PAID.
 * Prereqs: `pnpm --dir sim sim:up && pnpm --dir sim seed-buyer`.
 * Run: pnpm --filter @ubay/mock-api smoke:chain
 */
import { createUbayClient, formatDemoUsd, type Address, type Hex } from '@ubay/shared';
import { buildApp } from '../src/app.js';
import { configFromEnv } from '../src/config.js';
import { computeUserOpHash } from '../src/store.js';

const simSpec = '@ubay/sim';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const sim: any = await import(simSpec);
const state = sim.readState();
if (!state.testKeys?.buyerOwner || !state.buyer?.account) throw new Error('No seeded buyer: run `pnpm --dir sim seed-buyer`');
const ownerPk = state.testKeys.buyerOwner as Hex;
const buyerAddress = state.buyer.account as Address;

const cfg = configFromEnv({ ...process.env, MOCK_CHAIN: 'sim', API_PORT: '0' });
const { app, store, poller } = await buildApp({ ...cfg, logger: false });
await app.listen({ host: '127.0.0.1', port: 0 });
const addr = app.server.address();
if (!addr || typeof addr === 'string') throw new Error('no address');
const baseUrl = `http://127.0.0.1:${addr.port}`;
const log = (...a: unknown[]) => console.log('[chain-smoke]', ...a);

async function bundler<T>(method: string, params: unknown[]): Promise<T> {
  const r = await fetch(`${baseUrl}/bundler`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const j = (await r.json()) as { result?: T; error?: { message: string } };
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result as T;
}

try {
  const merchant = createUbayClient({ baseUrl, auth: cfg.merchantApiKey });
  const inv = await merchant.createInvoice({ externalRef: `smoke-${Date.now()}`, description: 'Golden Badge', amount: '10000000', buyerAddress });
  log('invoice', inv.id, formatDemoUsd(inv.amount), '→', inv.receivingAddress);
  const buyer = createUbayClient({ baseUrl, auth: inv.checkoutToken });

  const { attempt } = await buyer.startAttempt(inv.id, { sender: buyerAddress, chainId: inv.chainId });
  const account = await sim.buyerAccount(state, ownerPk);
  const callData: Hex = await account.encodeCalls([{ to: attempt.call.to, value: 0n, data: attempt.call.data }]);
  const deployed: boolean = await account.isDeployed();
  const factoryArgs = deployed ? {} : await account.getFactoryArgs();
  const nonce: bigint = await account.getNonce();
  const base = {
    sender: buyerAddress,
    nonce: `0x${nonce.toString(16)}` as Hex,
    ...(factoryArgs.factory ? { factory: factoryArgs.factory as Address, factoryData: factoryArgs.factoryData as Hex } : {}),
    callData,
  };

  const stub = await buyer.sponsor({ invoiceId: inv.id, attemptId: attempt.id, mode: 'stub', entryPoint: attempt.entryPoint, chainId: inv.chainId, userOperation: base });
  const fees = (await bundler<{ fast: { maxFeePerGas: Hex; maxPriorityFeePerGas: Hex } }>('pimlico_getUserOperationGasPrice', [])).fast;
  const est = await bundler<{ callGasLimit: Hex; verificationGasLimit: Hex; preVerificationGas: Hex }>('eth_estimateUserOperationGas', [
    {
      ...base,
      ...fees,
      paymaster: stub.paymaster,
      paymasterData: stub.paymasterData,
      paymasterVerificationGasLimit: stub.paymasterVerificationGasLimit,
      paymasterPostOpGasLimit: stub.paymasterPostOpGasLimit,
      signature: await account.getStubSignature(),
    },
    attempt.entryPoint,
  ]);
  const gas = { callGasLimit: est.callGasLimit, verificationGasLimit: est.verificationGasLimit, preVerificationGas: est.preVerificationGas, ...fees };
  log('estimated', gas);

  const sp = await buyer.sponsor({ invoiceId: inv.id, attemptId: attempt.id, mode: 'final', entryPoint: attempt.entryPoint, chainId: inv.chainId, userOperation: { ...base, ...gas } });
  const unsigned = {
    ...base,
    ...gas,
    paymaster: sp.paymaster,
    paymasterVerificationGasLimit: sp.paymasterVerificationGasLimit,
    paymasterPostOpGasLimit: sp.paymasterPostOpGasLimit,
    paymasterData: sp.paymasterData,
  };
  const big = (h: Hex) => BigInt(h);
  const signature: Hex = await account.signUserOperation({
    ...unsigned,
    nonce,
    callGasLimit: big(gas.callGasLimit),
    verificationGasLimit: big(gas.verificationGasLimit),
    preVerificationGas: big(gas.preVerificationGas),
    maxFeePerGas: big(gas.maxFeePerGas),
    maxPriorityFeePerGas: big(gas.maxPriorityFeePerGas),
    paymasterVerificationGasLimit: big(sp.paymasterVerificationGasLimit),
    paymasterPostOpGasLimit: big(sp.paymasterPostOpGasLimit),
    chainId: inv.chainId,
  });
  const userOp = { ...unsigned, signature };
  const userOpHash = computeUserOpHash(userOp, store.chain);
  await buyer.patchAttempt(attempt.id, { event: 'signed', userOp, userOpHash });
  const sub = await buyer.submitAttempt(attempt.id);
  log('submitted', sub);

  const deadline = Date.now() + 60_000;
  let etag: string | null = null;
  for (;;) {
    const r = await buyer.getInvoiceStatus(inv.id, { etag, waitSeconds: 5 });
    if (!r.notModified) {
      etag = r.etag;
      log('status', r.status.state, r.status.attempt?.state, `${r.status.confirmations.current}/${r.status.confirmations.required}`);
      if (r.status.state !== 'AWAITING_PAYMENT' && r.status.state !== 'CONFIRMING') break;
      if (r.status.attempt?.resolved) break;
    }
    if (Date.now() > deadline) throw new Error(`timeout; poller error: ${poller?.lastError}`);
  }
  const d = await merchant.getMerchantInvoice(inv.id);
  log('final', d.invoice.state, 'transfers', d.transfers.map((t) => `${t.classification} ${t.amount} log#${t.logIndex}`), 'fulfillment', d.fulfillment?.payload);
  if (d.invoice.state !== 'PAID' || d.transfers.length !== 1 || !d.fulfillment) throw new Error('chain smoke FAILED');
  log('OK');
} finally {
  await app.close();
}
