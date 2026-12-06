/**
 * Demo seed (MOCK_SEED=demo / POST /__mock/reset {seed:"demo"}): every state and exception case is present,
 * every seeded invoice's responses pass the @ubay/shared schemas, the store invariants hold, the open invoices
 * can still be paid, and the same start time always gives the same data.
 */
import { afterEach, describe, expect, it } from 'vitest';
import {
  InvoiceSchema,
  InvoiceStatusSchema,
  MerchantInvoiceDetailSchema,
  MerchantInvoiceListResponseSchema,
  type CreateInvoiceResponse,
  type MerchantInvoiceDetail,
} from '@ubay/shared';
import { BUYER, T0, mine, payFlow, setup, type Ctx } from './helpers.js';
import { SEED_CONFIRMING_HOLD_S, buildApp, configFromEnv, parseSeedName, type SeededInvoice } from '../src/index.js';

const DAY = 86_400;
const FAKE_HEX = /^0x5eed[0-9a-f]+$/;

let ctxs: Ctx[] = [];
afterEach(async () => {
  await Promise.all(ctxs.map((c) => c.close()));
  ctxs = [];
});

async function seeded(opts: { now?: number } = {}): Promise<Ctx> {
  const ctx = await setup({ seed: 'demo', seedBuyer: BUYER, ...opts });
  ctxs.push(ctx);
  return ctx;
}

async function details(ctx: Ctx): Promise<MerchantInvoiceDetail[]> {
  const list = MerchantInvoiceListResponseSchema.parse(await ctx.merchant.listMerchantInvoices({ limit: 200 }));
  return Promise.all(list.items.map(async (i) => MerchantInvoiceDetailSchema.parse(await ctx.merchant.getMerchantInvoice(i.id))));
}

/** Derive the seeded case from API evidence only. */
function classify(x: MerchantInvoiceDetail): SeededInvoice['case'] {
  const inv = x.invoice;
  const cls = x.transfers.map((t) => t.classification);
  const atts = x.attempts.map((a) => a.state);
  switch (inv.state) {
    case 'AWAITING_PAYMENT':
      return 'AWAITING';
    case 'CONFIRMING':
      return 'CONFIRMING';
    case 'EXPIRED':
      return 'EXPIRED';
    case 'NEEDS_REVIEW':
      return inv.reviewReason!;
    case 'PAID':
      if (cls.includes('DUPLICATE_AFTER_PAID')) return 'PAID_DUPLICATE';
      if (cls.includes('UNMATCHED_WRONG_TOKEN')) return 'PAID_WITH_WRONG_TOKEN';
      if (atts.includes('REJECTED_SPONSORSHIP')) return 'PAID_AFTER_SPONSOR_REJECTED';
      if (atts.includes('INCLUDED_REVERTED')) return 'PAID_AFTER_REVERT';
      return 'PAID';
  }
}

describe('demo seed', () => {
  it('seeds ~14 Dream Town invoices over the last 7 days covering every state and case', async () => {
    const ctx = await seeded();
    const all = await details(ctx);
    expect(all.length).toBeGreaterThanOrEqual(12);
    expect(all.length).toBeLessThanOrEqual(16);
    const now = ctx.store.now();
    const prices: Record<string, string> = { 'Dream Town Lantern': '10000000', 'Golden Badge': '2500000', 'Old Town Key': '25000000' };
    const skus: Record<string, string> = { 'Dream Town Lantern': 'dt-lantern', 'Golden Badge': 'dt-badge', 'Old Town Key': 'dt-key' };
    for (const x of all) {
      const inv = x.invoice;
      expect(inv.merchant.name).toBe('Demo Shop');
      expect(prices[inv.description!]).toBe(inv.amount);
      expect(inv.externalRef).toMatch(new RegExp(`^${skus[inv.description!]}-[0-9a-z]+$`));
      expect(inv.createdAt).toBeGreaterThanOrEqual(now - 7 * DAY);
      expect(inv.createdAt).toBeLessThanOrEqual(now);
      expect(inv.buyerAddress).toBe(BUYER);
    }
    // list is newest first and ids sort like createdAt
    const created = all.map((x) => x.invoice.createdAt);
    expect(created).toEqual([...created].sort((a, b) => b - a));

    const cases = all.map(classify);
    const count = (c: string) => cases.filter((x) => x === c).length;
    expect(count('PAID')).toBeGreaterThanOrEqual(3);
    expect(count('AWAITING')).toBeGreaterThanOrEqual(1);
    expect(count('AWAITING')).toBeLessThanOrEqual(2);
    for (const c of ['CONFIRMING', 'UNDERPAID', 'OVERPAID', 'LATE', 'EXPIRED', 'PAID_DUPLICATE', 'PAID_WITH_WRONG_TOKEN', 'PAID_AFTER_SPONSOR_REJECTED', 'PAID_AFTER_REVERT']) {
      expect(count(c), c).toBe(1);
    }
    const states = new Set(all.map((x) => x.invoice.state));
    expect([...states].sort()).toEqual(['AWAITING_PAYMENT', 'CONFIRMING', 'EXPIRED', 'NEEDS_REVIEW', 'PAID']);
    const exactPaid = all.filter((x) => x.invoice.state === 'PAID');
    expect(exactPaid.length).toBeGreaterThanOrEqual(6);
    for (const x of exactPaid) {
      expect(x.fulfillment?.payload.unlockCode).toMatch(/^DT-[0-9A-Z]{4}$/);
      expect(x.transfers.find((t) => t.id === x.transfers.find((tt) => tt.classification === 'EXACT')?.id)?.amount).toBe(x.invoice.amount);
    }
  });

  it('each case has consistent attempts, transfers, fulfillment and audit', async () => {
    const ctx = await seeded();
    const all = await details(ctx);
    const one = (c: string) => all.find((x) => classify(x) === c)!;
    const cls = (x: MerchantInvoiceDetail) => x.transfers.map((t) => t.classification);
    const atts = (x: MerchantInvoiceDetail) => x.attempts.map((a) => `${a.seq}:${a.state}`);

    for (const [c, amount, diff] of [['UNDERPAID', '9900000', '-100000'], ['OVERPAID', '10100000', '100000']] as const) {
      const x = one(c);
      expect(x.invoice.state).toBe('NEEDS_REVIEW');
      expect(x.summary).toMatchObject({ reviewReason: c, expectedAmount: '10000000', verifiedAmount: amount, difference: diff, fulfilled: false });
      expect(cls(x)).toEqual([c]);
      expect(x.transfers[0]!.source).toBe('ADDRESS_SCAN');
      expect(x.fulfillment).toBeNull();
    }
    const late = one('LATE');
    expect(late.summary.reviewReason).toBe('LATE');
    expect(cls(late)).toEqual(['LATE']);
    expect(late.transfers[0]!.blockTimestamp).toBeGreaterThan(late.invoice.expiresAt + late.invoice.graceSeconds);
    expect(late.audit.filter((e) => e.event === 'invoice.transition').map((e) => `${e.fromState}->${e.toState}`)).toEqual([
      'AWAITING_PAYMENT->EXPIRED',
      'EXPIRED->NEEDS_REVIEW',
    ]);

    const dup = one('PAID_DUPLICATE');
    expect(cls(dup)).toEqual(['EXACT', 'DUPLICATE_AFTER_PAID']);
    expect(dup.summary.exceptions).toEqual(['DUPLICATE_AFTER_PAID']);
    expect(dup.fulfillment?.verifiedTransferId).toBe(dup.transfers[0]!.id);

    const expired = one('EXPIRED');
    expect(expired.attempts).toEqual([]);
    expect(expired.transfers).toEqual([]);
    expect(expired.invoice.expiresAt).toBeLessThan(ctx.store.now());

    const denied = one('PAID_AFTER_SPONSOR_REJECTED');
    expect(atts(denied)).toEqual(['1:REJECTED_SPONSORSHIP', '2:INCLUDED_SUCCESS']);
    expect(denied.attempts[0]).toMatchObject({ sponsorDenyCode: 'SPONSOR_DENIED_CALLDATA', userOpHash: null, userOp: null, bundleTxHash: null });
    expect(denied.transfers.map((t) => t.attemptId)).toEqual([denied.attempts[1]!.id]);

    const reverted = one('PAID_AFTER_REVERT');
    expect(atts(reverted)).toEqual(['1:INCLUDED_REVERTED', '2:INCLUDED_SUCCESS']);
    expect(reverted.attempts[0]!.resolutionReason).toBe('REVERTED');
    expect(cls(reverted)).toEqual(['EXACT']);
    expect(reverted.transfers[0]!.attemptId).toBe(reverted.attempts[1]!.id);
    expect(reverted.audit.filter((e) => e.event === 'invoice.transition').map((e) => `${e.fromState}->${e.toState}`)).toEqual([
      'AWAITING_PAYMENT->CONFIRMING',
      'CONFIRMING->AWAITING_PAYMENT',
      'AWAITING_PAYMENT->CONFIRMING',
      'CONFIRMING->PAID',
    ]);
    // the reverted op used a nonce, so the retry signs the next one
    expect(BigInt(reverted.attempts[1]!.opNonce!)).toBe(BigInt(reverted.attempts[0]!.opNonce!) + 1n);

    const wrong = one('PAID_WITH_WRONG_TOKEN');
    expect(wrong.invoice.state).toBe('PAID');
    const wt = wrong.transfers.find((t) => t.classification === 'UNMATCHED_WRONG_TOKEN')!;
    expect(wt).toMatchObject({ invoiceId: null, candidateInvoiceId: wrong.invoice.id, from: BUYER, to: wrong.invoice.receivingAddress });
    expect(wt.tokenAddress).not.toBe(wrong.invoice.token.address);
    expect(wrong.summary.verifiedAmount).toBe(wrong.invoice.amount);
    expect(wrong.fulfillment).not.toBeNull();

    const confirming = one('CONFIRMING');
    expect(atts(confirming)).toEqual(['1:SUBMITTED']);
    expect(confirming.invoice.confirmations.current).toBe(0);
  });

  it('every seeded invoice passes the schemas on GET /invoices/:id, /status, /merchant/invoices and /merchant/invoices/:id', async () => {
    const ctx = await seeded();
    const list = await ctx.merchant.listMerchantInvoices({ limit: 200 });
    MerchantInvoiceListResponseSchema.parse(list);
    for (const state of ['AWAITING_PAYMENT', 'CONFIRMING', 'PAID', 'NEEDS_REVIEW', 'EXPIRED'] as const) {
      MerchantInvoiceListResponseSchema.parse(await ctx.merchant.listMerchantInvoices({ state }));
    }
    for (const item of list.items) {
      for (const path of [`/invoices/${item.id}`, `/invoices/${item.id}/status`, `/merchant/invoices/${item.id}`]) {
        const res = await fetch(`${ctx.baseUrl}${path}`, { headers: { authorization: 'Bearer demo_merchant_key' } });
        expect(res.status, path).toBe(200);
        const body = await res.json();
        const schema = path.startsWith('/merchant') ? MerchantInvoiceDetailSchema : path.endsWith('/status') ? InvoiceStatusSchema : InvoiceSchema;
        const r = schema.safeParse(body);
        expect(r.success, `${path}: ${r.success ? '' : JSON.stringify(r.error.issues)}`).toBe(true);
      }
    }
  });

  it('invariants: ≤1 fulfillment per invoice, PAID ⇔ fulfillment, ≤1 open attempt, unique transfers, fake 0x5eed hex', async () => {
    const ctx = await seeded();
    const snap = ctx.store.snapshot() as {
      invoices: Array<{ id: string; state: string }>;
      fulfillments: Array<{ invoiceId: string }>;
      transfers: Array<{ chainId: number; txHash: string; logIndex: number; blockHash: string; from: string; to: string; tokenAddress: string; userOpHash: string | null }>;
    };
    for (const inv of snap.invoices) {
      const f = snap.fulfillments.filter((x) => x.invoiceId === inv.id).length;
      expect(f, inv.id).toBeLessThanOrEqual(1);
      expect(f === 1, `${inv.id} ${inv.state}`).toBe(inv.state === 'PAID');
    }
    const keys = snap.transfers.map((t) => `${t.chainId}:${t.txHash}:${t.logIndex}`);
    expect(new Set(keys).size).toBe(keys.length);

    const all = await details(ctx);
    const token = all[0]!.invoice.token.address;
    for (const x of all) {
      expect(x.attempts.filter((a) => a.resolvedAt === null).length).toBeLessThanOrEqual(1);
      expect(x.invoice.receivingAddress).toMatch(FAKE_HEX);
      for (const a of x.attempts) {
        for (const h of [a.userOpHash, a.bundleTxHash]) if (h !== null) expect(h).toMatch(FAKE_HEX);
        expect(a.sender).toBe(BUYER);
      }
      if (x.invoice.state === 'NEEDS_REVIEW') expect(x.fulfillment).toBeNull();
      // the audit trail is in time order and inside the invoice's life
      const at = x.audit.map((e) => e.at);
      expect(at).toEqual([...at].sort((a, b) => a - b));
      expect(at[0]).toBe(x.invoice.createdAt);
    }
    for (const t of snap.transfers) {
      for (const h of [t.txHash, t.blockHash]) expect(h).toMatch(FAKE_HEX);
      if (t.userOpHash) expect(t.userOpHash).toMatch(FAKE_HEX);
      expect(t.from).toBe(BUYER);
      expect(t.to).toMatch(FAKE_HEX);
      if (t.tokenAddress !== token) expect(t.tokenAddress).toMatch(FAKE_HEX);
    }
  });

  it('CONFIRMING finishes to PAID through the block timer shortly after startup', async () => {
    const ctx = await seeded();
    const x = (await details(ctx)).find((d) => d.invoice.state === 'CONFIRMING')!;
    await mine(ctx, 3);
    expect((await ctx.merchant.getMerchantInvoice(x.invoice.id)).invoice.state).toBe('CONFIRMING'); // held
    ctx.clock.advance(SEED_CONFIRMING_HOLD_S);
    await mine(ctx);
    let d = await ctx.merchant.getMerchantInvoice(x.invoice.id);
    expect(d.attempts[0]!.state).toBe('INCLUDED_SUCCESS');
    expect(d.invoice.state).toBe('CONFIRMING');
    await mine(ctx);
    d = MerchantInvoiceDetailSchema.parse(await ctx.merchant.getMerchantInvoice(x.invoice.id));
    expect(d.invoice.state).toBe('PAID');
    expect(d.fulfillment?.payload.unlockCode).toMatch(/^DT-/);
    expect(d.transfers.map((t) => t.classification)).toEqual(['EXACT']);
  });

  it('AWAITING invoices can still be paid by the demo buyer (normal wallet flow, real userOp hash check)', async () => {
    const ctx = await seeded();
    const snap = ctx.store.snapshot() as { invoices: Array<{ id: string; state: string; checkoutToken: string; expiresAt: number }> };
    const open = snap.invoices.filter((i) => i.state === 'AWAITING_PAYMENT');
    expect(open.length).toBeGreaterThanOrEqual(1);
    for (const o of open) {
      expect(o.expiresAt - ctx.store.now()).toBeGreaterThan(30 * 60);
      const inv = { ...(await ctx.merchant.getInvoice(o.id)), checkoutToken: o.checkoutToken, checkoutUrl: '' } as CreateInvoiceResponse;
      const buyer = ctx.buyer(inv);
      const att = await payFlow(ctx, inv, buyer);
      expect(att.state).toBe('SUBMITTED');
      await mine(ctx, 2);
      const full = await buyer.getInvoice(o.id);
      expect(full.state).toBe('PAID');
      expect(full.fulfillment).not.toBeNull();
    }
  });

  it('is deterministic for the same start time', async () => {
    const a = await seeded();
    const b = await seeded();
    const strip = (x: MerchantInvoiceDetail[]) => JSON.stringify(x);
    expect(strip(await details(a))).toBe(strip(await details(b)));
    expect(JSON.stringify(a.store.snapshot())).toBe(JSON.stringify(b.store.snapshot()));
    // a different start time only moves timestamps and ids; hashes and addresses stay the same
    const c = await seeded({ now: T0 + 3 * DAY });
    const hashes = (x: MerchantInvoiceDetail[]) => x.flatMap((d) => [d.invoice.receivingAddress, ...d.transfers.map((t) => t.txHash)]);
    expect(hashes(await details(c))).toEqual(hashes(await details(a)));
  });

  it('POST /__mock/reset: plain reset is empty, {seed:"demo"} reseeds the same data, unknown seed is 400', async () => {
    const ctx = await seeded();
    const before = JSON.stringify(await details(ctx));
    const post = (body: unknown) =>
      fetch(`${ctx.baseUrl}/__mock/reset`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

    let res = await post({});
    expect(await res.json()).toEqual({ ok: true, scenario: 'happy' });
    expect((await ctx.merchant.listMerchantInvoices()).items).toEqual([]);

    res = await post({ seed: 'demo' });
    expect(await res.json()).toMatchObject({ ok: true, seeded: 14 });
    expect(JSON.stringify(await details(ctx))).toBe(before);

    res = await post({ seed: 'lots' });
    expect(res.status).toBe(400);
  });

  it('no seed without MOCK_SEED; MOCK_SEED is refused in chain mode', async () => {
    const plain = await setup();
    ctxs.push(plain);
    expect((await plain.merchant.listMerchantInvoices()).items).toEqual([]);

    expect(parseSeedName(undefined)).toBeUndefined();
    expect(parseSeedName('none')).toBeUndefined();
    expect(parseSeedName('demo')).toBe('demo');
    expect(() => parseSeedName('everything')).toThrow(/MOCK_SEED/);
    expect(configFromEnv({ MOCK_SEED: 'demo', MOCK_SEED_BUYER: BUYER }).seed).toBe('demo');
    expect(configFromEnv({}).seed).toBeUndefined();
    await expect(
      buildApp({ ...configFromEnv({}), chain: {} as never, seed: 'demo' }),
    ).rejects.toThrow(/timer-mode only/);
  });
});
