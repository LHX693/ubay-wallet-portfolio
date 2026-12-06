import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ErrorEnvelopeSchema, createUbayClient, type CreateInvoiceResponse } from '@ubay/shared';
import { BUYER, MERCHANT_KEY, createInvoice, mine, paymentCallData, payFlow, setup, signedOp, sponsorBody, type Ctx } from './helpers.js';
import { computeUserOpHash } from '../src/index.js';

let ctx: Ctx;
beforeEach(async () => {
  ctx = await setup();
});
afterEach(async () => {
  await ctx.close();
});

async function raw(path: string, init: RequestInit & { headers?: Record<string, string> } = {}) {
  const res = await fetch(`${ctx.baseUrl}${path}`, init);
  const text = await res.text();
  return { status: res.status, headers: res.headers, json: text ? (JSON.parse(text) as unknown) : undefined };
}

const merchantHeaders = (extra: Record<string, string> = {}) => ({
  authorization: `Bearer ${MERCHANT_KEY}`,
  'content-type': 'application/json',
  ...extra,
});

describe('auth and errors', () => {
  it('returns the error envelope for 401/403/404', async () => {
    const r1 = await raw('/merchant/invoices');
    expect(r1.status).toBe(401);
    expect(ErrorEnvelopeSchema.parse(r1.json).error.code).toBe('UNAUTHORIZED');

    const inv = await createInvoice(ctx);
    const r2 = await raw('/merchant/invoices', { headers: { authorization: `Bearer ${inv.checkoutToken}` } });
    expect(r2.status).toBe(403);

    const other = await createInvoice(ctx);
    const r3 = await raw(`/invoices/${other.id}`, { headers: { authorization: `Bearer ${inv.checkoutToken}` } });
    expect(r3.status).toBe(403);

    const r4 = await raw('/invoices/inv_01JEB5Z7K3M2N4P6Q8R9S0T1V2', { headers: merchantHeaders() });
    expect(r4.status).toBe(404);
    expect(ErrorEnvelopeSchema.parse(r4.json).error.code).toBe('INVOICE_NOT_FOUND');

    const r5 = await raw('/nope');
    expect(ErrorEnvelopeSchema.parse(r5.json).error.code).toBe('NOT_FOUND');
  });

  it('validates POST /invoices', async () => {
    await expect(ctx.merchant.createInvoice({ amount: '10.5', buyerAddress: BUYER })).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_FAILED',
    });
    await expect(ctx.merchant.createInvoice({ amount: '1', buyerAddress: BUYER, ttlSeconds: 30 })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    await ctx.merchant.createInvoice({ externalRef: 'order-1042', amount: '10000000', buyerAddress: BUYER });
    await expect(ctx.merchant.createInvoice({ externalRef: 'order-1042', amount: '10000000', buyerAddress: BUYER })).rejects.toMatchObject({
      status: 409,
      code: 'EXTERNAL_REF_EXISTS',
    });
  });

  it('rejects wrong sender and wrong chain on POST attempts', async () => {
    const inv = await createInvoice(ctx);
    const buyer = ctx.buyer(inv);
    await expect(buyer.startAttempt(inv.id, { sender: '0x0000000000000000000000000000000000000001', chainId: 31337 })).rejects.toMatchObject({
      status: 422,
      code: 'SENDER_MISMATCH',
    });
    await expect(buyer.startAttempt(inv.id, { sender: BUYER, chainId: 84532 })).rejects.toMatchObject({ status: 422, code: 'WRONG_CHAIN' });
  });
});

describe('idempotency', () => {
  const body = JSON.stringify({ externalRef: 'idem-1', amount: '10000000', buyerAddress: BUYER });

  it('requires the header on POST/PATCH', async () => {
    const r = await raw('/invoices', { method: 'POST', headers: merchantHeaders(), body });
    expect(r.status).toBe(400);
    expect(ErrorEnvelopeSchema.parse(r.json).error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });

  it('replays the stored response for the same key + body, 422 for a different body', async () => {
    const a = await raw('/invoices', { method: 'POST', headers: merchantHeaders({ 'idempotency-key': 'k1' }), body });
    const b = await raw('/invoices', { method: 'POST', headers: merchantHeaders({ 'idempotency-key': 'k1' }), body });
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(b.headers.get('idempotency-replayed')).toBe('true');
    expect((b.json as { id: string }).id).toBe((a.json as { id: string }).id);
    const c = await raw('/invoices', {
      method: 'POST',
      headers: merchantHeaders({ 'idempotency-key': 'k1' }),
      body: JSON.stringify({ externalRef: 'idem-2', amount: '1', buyerAddress: BUYER }),
    });
    expect(c.status).toBe(422);
    expect(ErrorEnvelopeSchema.parse(c.json).error.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });
});

describe('attempts: start/resume, PATCH, submit', () => {
  let inv: CreateInvoiceResponse;
  beforeEach(async () => {
    inv = await createInvoice(ctx);
  });

  it('one open attempt per invoice: second POST resumes (200 + Attempt-Resumed)', async () => {
    const buyer = ctx.buyer(inv);
    const a = await buyer.startAttempt(inv.id, { sender: BUYER, chainId: 31337 });
    const b = await buyer.startAttempt(inv.id, { sender: BUYER, chainId: 31337 });
    expect(a.resumed).toBe(false);
    expect(b.resumed).toBe(true);
    expect(b.attempt.id).toBe(a.attempt.id);
    expect(a.attempt.call.to).toBe(inv.token.address);
    expect(a.attempt.call.data.startsWith('0xa9059cbb')).toBe(true);
    expect(a.attempt.entryPoint).toBe('0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108');
  });

  it('submit before signing → 409 ATTEMPT_NOT_SIGNED', async () => {
    const buyer = ctx.buyer(inv);
    const { attempt } = await buyer.startAttempt(inv.id, { sender: BUYER, chainId: 31337 });
    await expect(buyer.submitAttempt(attempt.id)).rejects.toMatchObject({ status: 409, code: 'ATTEMPT_NOT_SIGNED' });
  });

  it('PATCH signed: requires approved sponsorship, invoice calldata and a matching hash; same hash is a no-op', async () => {
    const buyer = ctx.buyer(inv);
    const { attempt } = await buyer.startAttempt(inv.id, { sender: BUYER, chainId: 31337 });
    const stub = await buyer.sponsor(sponsorBody(inv, attempt, 'stub'));
    expect(stub.isFinal).toBe(false);
    const stubOp = signedOp(inv, stub);
    await expect(
      buyer.patchAttempt(attempt.id, { event: 'signed', userOp: stubOp, userOpHash: computeUserOpHash(stubOp, ctx.store.chain) }),
    ).rejects.toMatchObject({ code: 'SPONSORSHIP_NOT_APPROVED' });

    const sp = await buyer.sponsor(sponsorBody(inv, attempt, 'final'));
    expect(sp.isFinal).toBe(true);
    expect(sp.validUntil).toBeLessThanOrEqual(inv.expiresAt + inv.graceSeconds);

    const badCall = signedOp(inv, sp, paymentCallData(inv, 1n));
    await expect(
      buyer.patchAttempt(attempt.id, { event: 'signed', userOp: badCall, userOpHash: computeUserOpHash(badCall, ctx.store.chain) }),
    ).rejects.toMatchObject({ code: 'CALLDATA_NOT_INVOICE' });

    const op = signedOp(inv, sp);
    await expect(buyer.patchAttempt(attempt.id, { event: 'signed', userOp: op, userOpHash: `0x${'00'.repeat(32)}` })).rejects.toMatchObject({
      status: 422,
      code: 'USEROP_HASH_MISMATCH',
    });
    const h = computeUserOpHash(op, ctx.store.chain);
    const signed = await buyer.patchAttempt(attempt.id, { event: 'signed', userOp: op, userOpHash: h });
    expect(signed.state).toBe('SIGNED');
    expect(signed.userOpHash).toBe(h.toLowerCase());
    const again = await buyer.patchAttempt(attempt.id, { event: 'signed', userOp: op, userOpHash: h });
    expect(again.stateVersion).toBe(signed.stateVersion);
    await expect(
      buyer.patchAttempt(attempt.id, { event: 'signed', userOp: { ...op, nonce: '0x1' }, userOpHash: `0x${'ab'.repeat(32)}` }),
    ).rejects.toMatchObject({ status: 409, code: 'ATTEMPT_STATE_CONFLICT' });

    // resume after "reload": SIGNED attempt comes back, submit relays the same op; repeat submit is safe
    const resumed = await buyer.startAttempt(inv.id, { sender: BUYER, chainId: 31337 });
    expect(resumed.attempt.state).toBe('SIGNED');
    expect(resumed.attempt.userOp?.signature).toBe(op.signature);
    const s1 = await buyer.submitAttempt(attempt.id);
    const s2 = await buyer.submitAttempt(attempt.id);
    expect([s1.state, s2.state]).toEqual(['SUBMITTED', 'SUBMITTED']);
    expect(s2.userOpHash).toBe(s1.userOpHash);
  });

  it.each([
    ['amount', 'SPONSOR_DENIED_AMOUNT', (i: CreateInvoiceResponse) => paymentCallData(i, 9_900_000n)],
    [
      'recipient',
      'SPONSOR_DENIED_RECIPIENT',
      (i: CreateInvoiceResponse) => paymentCallData({ ...i, receivingAddress: '0x000000000000000000000000000000000000dead' }),
    ],
    ['calldata', 'SPONSOR_DENIED_CALLDATA', () => '0xdeadbeef' as const],
  ] as const)('/sponsor denies a %s mismatch with %s (final → REJECTED_SPONSORSHIP)', async (_n, code, mk) => {
    const buyer = ctx.buyer(inv);
    const { attempt } = await buyer.startAttempt(inv.id, { sender: BUYER, chainId: 31337 });
    await expect(buyer.sponsor(sponsorBody(inv, attempt, 'stub', mk(inv)))).rejects.toMatchObject({ status: 403, code });
    expect((await buyer.getAttempt(attempt.id)).state).toBe('CREATED'); // stub denials do not change state
    await expect(buyer.sponsor(sponsorBody(inv, attempt, 'final', mk(inv)))).rejects.toMatchObject({ status: 403, code });
    const a = await buyer.getAttempt(attempt.id);
    expect(a.state).toBe('REJECTED_SPONSORSHIP');
    expect((await buyer.getInvoice(inv.id)).state).toBe('AWAITING_PAYMENT');
  });

  it('client_submit_failed with -32501 → REJECTED_SPONSORSHIP and invoice back to AWAITING_PAYMENT', async () => {
    const buyer = ctx.buyer(inv);
    const { attempt } = await buyer.startAttempt(inv.id, { sender: BUYER, chainId: 31337 });
    const sp = await buyer.sponsor(sponsorBody(inv, attempt, 'final'));
    const op = signedOp(inv, sp);
    const h = computeUserOpHash(op, ctx.store.chain);
    await buyer.patchAttempt(attempt.id, { event: 'signed', userOp: op, userOpHash: h });
    await buyer.patchAttempt(attempt.id, { event: 'client_submitted', bundlerReturnedHash: h });
    expect((await buyer.getInvoice(inv.id)).state).toBe('CONFIRMING');
    const a = await buyer.patchAttempt(attempt.id, { event: 'client_submit_failed', rpcError: { code: -32501, message: 'AA33 reverted' } });
    expect(a.state).toBe('REJECTED_SPONSORSHIP');
    expect((await buyer.getInvoice(inv.id)).state).toBe('AWAITING_PAYMENT');
  });
});

describe('status polling', () => {
  it('returns an ETag and 304 when unchanged; long-poll wakes on change', async () => {
    const inv = await createInvoice(ctx);
    const buyer = ctx.buyer(inv);
    const first = await buyer.getInvoiceStatus(inv.id);
    expect(first.notModified).toBe(false);
    expect(first.etag).toBeTruthy();
    const second = await buyer.getInvoiceStatus(inv.id, { etag: first.etag });
    expect(second.notModified).toBe(true);

    await payFlow(ctx, inv, buyer);
    const afterSubmit = await buyer.getInvoiceStatus(inv.id);
    if (afterSubmit.notModified) throw new Error('expected 200');
    const waiting = buyer.getInvoiceStatus(inv.id, { etag: afterSubmit.etag, waitSeconds: 5 });
    setTimeout(() => void mine(ctx), 50);
    const woke = await waiting;
    expect(woke.notModified).toBe(false);
    if (!woke.notModified) expect(woke.status.confirmations.current).toBe(1);
  });
});

describe('expiry and unmatched transfers', () => {
  it('refuses attempts with < 60 s left (410) and expires the invoice at expiresAt (409 afterwards)', async () => {
    const inv = await createInvoice(ctx, undefined, { ttlSeconds: 60 });
    const buyer = ctx.buyer(inv);
    await expect(buyer.startAttempt(inv.id, { sender: BUYER, chainId: 31337 })).rejects.toMatchObject({ status: 410, code: 'INVOICE_EXPIRED' });
    ctx.clock.advance(60);
    expect((await buyer.getInvoice(inv.id)).state).toBe('EXPIRED');
    await expect(buyer.startAttempt(inv.id, { sender: BUYER, chainId: 31337 })).rejects.toMatchObject({ status: 409, code: 'INVOICE_NOT_PAYABLE' });
  });

  it('abandons a CREATED attempt at expiry (A13) and refuses submit at/after expiresAt', async () => {
    const inv = await createInvoice(ctx, undefined, { ttlSeconds: 120 });
    const buyer = ctx.buyer(inv);
    const { attempt } = await buyer.startAttempt(inv.id, { sender: BUYER, chainId: 31337 });
    const sp = await buyer.sponsor(sponsorBody(inv, attempt, 'final'));
    const op = signedOp(inv, sp);
    await buyer.patchAttempt(attempt.id, { event: 'signed', userOp: op, userOpHash: computeUserOpHash(op, ctx.store.chain) });
    ctx.clock.advance(120);
    await expect(buyer.submitAttempt(attempt.id)).rejects.toMatchObject({ status: 410, code: 'INVOICE_EXPIRED' });

    const inv2 = await createInvoice(ctx, undefined, { ttlSeconds: 120 });
    const b2 = ctx.buyer(inv2);
    const { attempt: a2 } = await b2.startAttempt(inv2.id, { sender: BUYER, chainId: 31337 });
    ctx.clock.advance(120);
    const v = await b2.getAttempt(a2.id);
    expect(v.state).toBe('DROPPED');
    expect(v.resolutionReason).toBe('ABANDONED');
    expect((await b2.getInvoice(inv2.id)).state).toBe('EXPIRED');
  });

  it('wrong sender / token → UNMATCHED_* row, invoice unchanged', async () => {
    const inv = await createInvoice(ctx);
    for (const body of [
      { invoiceId: inv.id, from: '0x00000000000000000000000000000000000000aa' },
      { invoiceId: inv.id, token: '0x00000000000000000000000000000000000000bb' },
    ]) {
      const r = await raw('/__mock/transfer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      expect(r.status).toBe(201);
    }
    const d = await ctx.merchant.getMerchantInvoice(inv.id);
    expect(d.invoice.state).toBe('AWAITING_PAYMENT');
    expect(d.transfers.map((t) => [t.classification, t.invoiceId, t.candidateInvoiceId])).toEqual([
      ['UNMATCHED_WRONG_SENDER', null, inv.id],
      ['UNMATCHED_WRONG_TOKEN', null, inv.id],
    ]);
    expect(d.summary.verifiedAmount).toBeNull();
    expect(d.summary.exceptions).toEqual(['UNMATCHED_WRONG_SENDER', 'UNMATCHED_WRONG_TOKEN']);
  });

  it('a late direct transfer moves an EXPIRED invoice to NEEDS_REVIEW (LATE)', async () => {
    const inv = await createInvoice(ctx, undefined, { ttlSeconds: 60 });
    ctx.clock.advance(60 + 121);
    expect((await ctx.merchant.getInvoice(inv.id)).state).toBe('EXPIRED');
    await raw('/__mock/transfer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ invoiceId: inv.id }) });
    const d = await ctx.merchant.getMerchantInvoice(inv.id);
    expect(d.invoice.state).toBe('NEEDS_REVIEW');
    expect(d.invoice.reviewReason).toBe('LATE');
  });
});

describe('merchant list, CORS, mock controls', () => {
  it('paginates newest first and filters by state', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) ids.push((await createInvoice(ctx)).id);
    const p1 = await ctx.merchant.listMerchantInvoices({ limit: 2 });
    expect(p1.items).toHaveLength(2);
    expect(p1.nextCursor).not.toBeNull();
    const p2 = await ctx.merchant.listMerchantInvoices({ limit: 2, cursor: p1.nextCursor! });
    expect(p2.items).toHaveLength(1);
    expect(p2.nextCursor).toBeNull();
    expect(new Set([...p1.items, ...p2.items].map((i) => i.id))).toEqual(new Set(ids));
    expect((await ctx.merchant.listMerchantInvoices({ state: 'PAID' })).items).toHaveLength(0);
  });

  it('answers CORS preflight for the wallet and merchant origins', async () => {
    for (const origin of ['http://localhost:5173', 'http://localhost:5174']) {
      const r = await fetch(`${ctx.baseUrl}/invoices`, {
        method: 'OPTIONS',
        headers: { origin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization,idempotency-key,content-type' },
      });
      expect(r.status).toBeLessThan(300);
      expect(r.headers.get('access-control-allow-origin')).toBe(origin);
    }
    const bad = await fetch(`${ctx.baseUrl}/health`, { headers: { origin: 'http://evil.example' } });
    expect(bad.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('/__mock/reset clears state and sets the default scenario; /__mock/state reports it', async () => {
    await createInvoice(ctx);
    const r = await raw('/__mock/reset', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ scenario: 'late' }) });
    expect(r.json).toEqual({ ok: true, scenario: 'late' });
    const s = await raw('/__mock/state');
    expect(s.json).toMatchObject({ defaultScenario: 'late', counts: { invoices: 0 } });
    expect((await ctx.merchant.health()).mock?.scenario).toBe('late');
  });

  it('rejects unknown X-Mock-Scenario values', async () => {
    const c = createUbayClient({ baseUrl: ctx.baseUrl, auth: MERCHANT_KEY, headers: { 'x-mock-scenario': 'nope' } });
    await expect(c.createInvoice({ amount: '1', buyerAddress: BUYER })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});
