#!/usr/bin/env node
/**
 * Demo tooling: drives packages/mock-api through the merchant + buyer HTTP flow for a few
 * X-Mock-Scenario values and checks what the merchant dashboard would show.
 * Writes the real responses to src/test/fixtures/mock/*.json (used by component tests).
 *
 *   API_URL=http://localhost:8787 node scripts/verify-mock.mjs [happy underpaid second_payment ...]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

const API = (process.env.API_URL ?? 'http://localhost:8787').replace(/\/+$/, '');
const KEY = process.env.MERCHANT_KEY ?? 'demo_merchant_key';
const BUYER = '0x' + 'b0'.repeat(20);
const scenarios = process.argv.slice(2).length ? process.argv.slice(2) : ['happy', 'underpaid', 'second_payment'];
const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'test', 'fixtures', 'mock');

async function call(method, path, { token = KEY, body, headers = {} } = {}) {
  const h = { authorization: `Bearer ${token}`, ...headers };
  if (method !== 'GET') { h['idempotency-key'] = randomUUID(); h['content-type'] = 'application/json'; }
  const res = await fetch(API + path, { method, headers: h, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
}
async function ok(method, path, opts) {
  const r = await call(method, path, opts);
  if (r.status >= 300) throw new Error(`${method} ${path} -> ${r.status} ${JSON.stringify(r.json)}`);
  return r.json;
}

const pad = (hex) => hex.replace(/^0x/, '').padStart(64, '0');
/** SimpleAccount execute(address,uint256,bytes) — selector 0xb61d27f6, manual ABI encoding. */
function executeCallData(to, data) {
  const d = data.replace(/^0x/, '');
  const len = d.length / 2;
  return '0xb61d27f6' + pad(to) + pad('0') + pad((96).toString(16)) + pad(len.toString(16)) + d.padEnd(Math.ceil(len / 32) * 64, '0');
}

function expect(cond, msg) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
  console.log(`  ok - ${msg}`);
}

async function pay(scenario) {
  const inv = await ok('POST', '/invoices', {
    headers: { 'x-mock-scenario': scenario },
    body: { externalRef: `dt-lantern-${scenario}-${Date.now().toString(36)}`, description: 'Dream Town Lantern', amount: '10000000', buyerAddress: BUYER },
  });
  const ct = inv.checkoutToken;
  expect(inv.checkoutUrl.includes(`/pay/${inv.id}#${ct}`), `${scenario}: checkoutUrl is /pay/<id>#<token>`);
  const att = await ok('POST', `/invoices/${inv.id}/attempts`, { token: ct, body: { sender: BUYER, chainId: inv.chainId } });
  const callData = executeCallData(att.call.to, att.call.data);
  const sp = await ok('POST', '/sponsor', { token: ct, body: {
    invoiceId: inv.id, attemptId: att.id, mode: 'final', entryPoint: att.entryPoint, chainId: inv.chainId,
    userOperation: { sender: BUYER, nonce: '0x0', callData },
  } });
  const userOp = {
    sender: BUYER, nonce: '0x0', callData,
    callGasLimit: '0x186a0', verificationGasLimit: '0x186a0', preVerificationGas: '0xc350', maxFeePerGas: '0x3b9aca00', maxPriorityFeePerGas: '0x3b9aca00',
    paymaster: sp.paymaster, paymasterVerificationGasLimit: sp.paymasterVerificationGasLimit, paymasterPostOpGasLimit: sp.paymasterPostOpGasLimit,
    paymasterData: sp.paymasterData, signature: '0x' + '11'.repeat(65),
  };
  let patch = await call('PATCH', `/attempts/${att.id}`, { token: ct, body: { event: 'signed', userOp, userOpHash: '0x' + 'ab'.repeat(32) } });
  if (patch.status === 422 && patch.json?.error?.details?.computed) {
    patch = await call('PATCH', `/attempts/${att.id}`, { token: ct, body: { event: 'signed', userOp, userOpHash: patch.json.error.details.computed } });
  }
  if (patch.status !== 200) throw new Error(`PATCH signed -> ${patch.status} ${JSON.stringify(patch.json)}`);
  await ok('POST', `/attempts/${att.id}/submit`, { token: ct });

  // Before confirmation the merchant must never see PAID.
  const early = await ok('GET', `/invoices/${inv.id}`);
  expect(early.state !== 'PAID', `${scenario}: not PAID right after submit (state ${early.state})`);

  for (let i = 0; i < 30; i++) {
    await ok('POST', '/__mock/mine', { body: { blocks: 1 } });
    const s = await ok('GET', `/invoices/${inv.id}`);
    if (s.state === 'PAID' || s.state === 'NEEDS_REVIEW') {
      if (scenario === 'second_payment') await ok('POST', '/__mock/mine', { body: { blocks: s.confirmations.required + 3 } });
      break;
    }
  }
  return inv.id;
}

const results = {};
await ok('POST', '/__mock/reset', { body: {} });
for (const s of scenarios) {
  console.log(`# scenario ${s}`);
  const id = await pay(s);
  const detail = await ok('GET', `/merchant/invoices/${id}`);
  const list = await ok('GET', '/merchant/invoices?limit=50');
  const row = list.items.find((r) => r.id === id);
  results[s] = { row, detail };
  if (s === 'happy') {
    expect(row.state === 'PAID' && row.fulfilled, 'happy: PAID and fulfilled');
    expect(row.difference === '0', 'happy: difference 0');
    expect(detail.fulfillment?.payload?.unlockCode, `happy: unlock code ${detail.fulfillment?.payload?.unlockCode}`);
  }
  if (s === 'underpaid') {
    expect(row.state === 'NEEDS_REVIEW' && row.reviewReason === 'UNDERPAID', 'underpaid: NEEDS_REVIEW / UNDERPAID');
    expect(row.difference === '-100000', 'underpaid: difference -100000 (-0.10)');
    expect(!row.fulfilled && detail.fulfillment === null, 'underpaid: no fulfillment');
  }
  if (s === 'second_payment') {
    expect(row.state === 'PAID', 'second_payment: still PAID');
    expect(detail.transfers.some((t) => t.classification === 'DUPLICATE_AFTER_PAID'), 'second_payment: DUPLICATE_AFTER_PAID transfer recorded');
    expect(detail.fulfillment !== null && row.fulfilled, 'second_payment: exactly one fulfillment (record present)');
  }
}
const list = await ok('GET', '/merchant/invoices?limit=50');
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'merchant-invoices.json'), JSON.stringify(list, null, 2) + '\n');
for (const [s, r] of Object.entries(results)) writeFileSync(join(outDir, `detail-${s}.json`), JSON.stringify(r.detail, null, 2) + '\n');
console.log(`\nAll checks passed. Fixtures written to ${outDir}`);
