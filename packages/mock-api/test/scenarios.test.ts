/**
 * Every scenario runs through the @ubay/shared client, which validates EVERY response with the zod schemas.
 * Merchant list/detail and health are fetched at the end of each scenario too, so all response shapes are covered.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  HealthResponseSchema,
  InvoiceSchema,
  MerchantInvoiceDetailSchema,
  MerchantInvoiceListResponseSchema,
  UbayApiError,
  type CreateInvoiceResponse,
  type UbayClient,
} from '@ubay/shared';
import { BUYER, createInvoice, mine, payFlow, setup, signedOp, sponsorBody, type Ctx } from './helpers.js';
import { computeUserOpHash } from '../src/index.js';

let ctx: Ctx;
beforeEach(async () => {
  ctx = await setup();
});
afterEach(async () => {
  await ctx.close();
});

async function assertAllShapes(inv: CreateInvoiceResponse) {
  const detail = await ctx.merchant.getMerchantInvoice(inv.id);
  MerchantInvoiceDetailSchema.parse(detail);
  MerchantInvoiceListResponseSchema.parse(await ctx.merchant.listMerchantInvoices());
  HealthResponseSchema.parse(await ctx.merchant.health());
  InvoiceSchema.parse(await ctx.merchant.getInvoice(inv.id));
  return detail;
}

async function status(buyer: UbayClient, id: string) {
  const r = await buyer.getInvoiceStatus(id);
  if (r.notModified) throw new Error('unexpected 304');
  return r.status;
}

describe('mock scenarios (responses validated by @ubay/shared)', () => {
  it('happy: SUBMITTED/CONFIRMING → confirmations 0..2 → PAID with one fulfillment', async () => {
    const inv = await createInvoice(ctx, 'happy');
    expect(inv.checkoutUrl).toBe(`http://localhost:5173/pay/${inv.id}#${inv.checkoutToken}`);
    const buyer = ctx.buyer(inv);
    const att = await payFlow(ctx, inv, buyer);
    expect(att.state).toBe('SUBMITTED');
    let s = await status(buyer, inv.id);
    expect(s.state).toBe('CONFIRMING');
    expect(s.confirmations).toEqual({ current: 0, required: 2 });

    await mine(ctx);
    s = await status(buyer, inv.id);
    expect(s.state).toBe('CONFIRMING');
    expect(s.attempt?.state).toBe('INCLUDED_SUCCESS');
    expect(s.confirmations).toEqual({ current: 1, required: 2 });

    await mine(ctx);
    s = await status(buyer, inv.id);
    expect(s.state).toBe('PAID');
    expect(s.fulfilled).toBe(true);
    const full = await buyer.getInvoice(inv.id);
    expect(full.fulfillment?.payload.unlockCode).toMatch(/^DT-/);
    expect(full.paidTxHash).toMatch(/^0x[0-9a-f]{64}$/);

    await mine(ctx, 3);
    const d = await assertAllShapes(inv);
    expect(d.transfers.map((t) => t.classification)).toEqual(['EXACT']);
    expect(d.summary.difference).toBe('0');
    expect(d.fulfillment).not.toBeNull();
    expect(d.audit.length).toBeGreaterThan(3);
  });

  it.each([
    ['underpaid', 'UNDERPAID', '9900000', '-100000'],
    ['overpaid', 'OVERPAID', '10100000', '100000'],
    ['late', 'LATE', '10000000', '0'],
  ] as const)('%s: → NEEDS_REVIEW (%s), no fulfillment', async (scenario, reason, verified, diff) => {
    const inv = await createInvoice(ctx, scenario);
    const buyer = ctx.buyer(inv);
    await payFlow(ctx, inv, buyer);
    await mine(ctx, 2);
    const s = await status(buyer, inv.id);
    expect(s.state).toBe('NEEDS_REVIEW');
    expect(s.reviewReason).toBe(reason);
    expect(s.fulfilled).toBe(false);
    const d = await assertAllShapes(inv);
    expect(d.summary.verifiedAmount).toBe(verified);
    expect(d.summary.difference).toBe(diff);
    expect(d.summary.exceptions).toEqual([reason]);
    expect(d.fulfillment).toBeNull();
  });

  it('revert: attempt #1 INCLUDED_REVERTED → AWAITING_PAYMENT; attempt #2 pays', async () => {
    const inv = await createInvoice(ctx, 'revert');
    const buyer = ctx.buyer(inv);
    await payFlow(ctx, inv, buyer);
    await mine(ctx);
    expect((await status(buyer, inv.id)).attempt?.state).toBe('INCLUDED_REVERTED');
    expect((await status(buyer, inv.id)).state).toBe('CONFIRMING');
    await mine(ctx);
    let s = await status(buyer, inv.id);
    expect(s.state).toBe('AWAITING_PAYMENT');
    expect(s.attempt).toMatchObject({ state: 'INCLUDED_REVERTED', resolved: true });

    const att2 = await payFlow(ctx, inv, buyer);
    expect(att2.seq).toBe(2);
    await mine(ctx, 2);
    s = await status(buyer, inv.id);
    expect(s.state).toBe('PAID');
    const d = await assertAllShapes(inv);
    expect(d.attempts.map((a) => a.state)).toEqual(['INCLUDED_REVERTED', 'INCLUDED_SUCCESS']);
    expect(d.transfers).toHaveLength(1);
  });

  it('sponsor_denied: final sponsorship → 403 SPONSOR_DENIED_CALLDATA, attempt REJECTED_SPONSORSHIP, invoice unchanged', async () => {
    const inv = await createInvoice(ctx, 'sponsor_denied');
    const buyer = ctx.buyer(inv);
    const { attempt } = await buyer.startAttempt(inv.id, { sender: BUYER, chainId: inv.chainId });
    await buyer.sponsor(sponsorBody(inv, attempt, 'stub'));
    const err = await buyer.sponsor(sponsorBody(inv, attempt, 'final')).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UbayApiError);
    expect(err).toMatchObject({ status: 403, code: 'SPONSOR_DENIED_CALLDATA' });
    const a = await buyer.getAttempt(attempt.id);
    expect(a.state).toBe('REJECTED_SPONSORSHIP');
    expect(a.sponsorDenyCode).toBe('SPONSOR_DENIED_CALLDATA');
    expect(a.resolvedAt).not.toBeNull();
    const s = await status(buyer, inv.id);
    expect(s.state).toBe('AWAITING_PAYMENT');
    expect(s.attempt).toMatchObject({ state: 'REJECTED_SPONSORSHIP', sponsorDenyCode: 'SPONSOR_DENIED_CALLDATA' });
    await assertAllShapes(inv);
  });

  it('sponsor_unavailable: first /sponsor → 503 SPONSOR_UNAVAILABLE (attempt stays CREATED); retry on the same attempt pays', async () => {
    const inv = await createInvoice(ctx, 'sponsor_unavailable');
    const buyer = ctx.buyer(inv);
    const { attempt } = await buyer.startAttempt(inv.id, { sender: BUYER, chainId: inv.chainId });
    await expect(buyer.sponsor(sponsorBody(inv, attempt, 'stub'))).rejects.toMatchObject({ status: 503, code: 'SPONSOR_UNAVAILABLE' });
    const a = await buyer.getAttempt(attempt.id);
    expect(a.state).toBe('CREATED');
    expect(a.sponsorDenyCode).toBe('SPONSOR_UNAVAILABLE');
    // Try again: same attempt (resumed), sponsorship succeeds.
    const att = await payFlow(ctx, inv, buyer);
    expect(att.id).toBe(attempt.id);
    expect(att.sponsorDenyCode).toBeNull();
    await mine(ctx, 2);
    expect((await status(buyer, inv.id)).state).toBe('PAID');
    await assertAllShapes(inv);
  });

  it('second_payment: PAID, then a second exact transfer → DUPLICATE_AFTER_PAID; still one fulfillment', async () => {
    const inv = await createInvoice(ctx, 'second_payment');
    const buyer = ctx.buyer(inv);
    await payFlow(ctx, inv, buyer);
    await mine(ctx, 2);
    expect((await status(buyer, inv.id)).state).toBe('PAID');
    await mine(ctx, 2);
    const s = await status(buyer, inv.id);
    expect(s.state).toBe('PAID');
    const d = await assertAllShapes(inv);
    expect(d.transfers.map((t) => t.classification)).toEqual(['EXACT', 'DUPLICATE_AFTER_PAID']);
    expect(d.summary.exceptions).toEqual(['DUPLICATE_AFTER_PAID']);
    expect(d.summary.verifiedAmount).toBe('20000000');
    expect(ctx.store.snapshot().counts).toMatchObject({ fulfillments: 1 });
    expect(d.audit.some((e) => e.event === 'exception.second_payment')).toBe(true);
  });

  it('slow: stays CONFIRMING (op never included)', async () => {
    const inv = await createInvoice(ctx, 'slow');
    const buyer = ctx.buyer(inv);
    await payFlow(ctx, inv, buyer);
    await mine(ctx, 10);
    const s = await status(buyer, inv.id);
    expect(s.state).toBe('CONFIRMING');
    expect(s.attempt?.state).toBe('SUBMITTED');
    expect(s.confirmations.current).toBe(0);
    // resume returns the same in-flight attempt, never a new one
    const again = await buyer.startAttempt(inv.id, { sender: BUYER, chainId: inv.chainId });
    expect(again.resumed).toBe(true);
    expect(again.attempt.state).toBe('SUBMITTED');
    await assertAllShapes(inv);
  });

  it('X-Mock-Scenario on a buyer request overrides the invoice scenario for that attempt', async () => {
    const inv = await createInvoice(ctx); // server default: happy
    const buyer = ctx.buyer(inv, { 'x-mock-scenario': 'underpaid' });
    await payFlow(ctx, inv, buyer);
    await mine(ctx, 2);
    expect((await status(buyer, inv.id)).reviewReason).toBe('UNDERPAID');
  });

  it('uses MOCK_SCENARIO-style default when no header is sent', async () => {
    await ctx.close();
    ctx = await setup({ scenario: 'slow' });
    const inv = await createInvoice(ctx);
    const buyer = ctx.buyer(inv);
    await payFlow(ctx, inv, buyer);
    await mine(ctx, 5);
    expect((await status(buyer, inv.id)).state).toBe('CONFIRMING');
  });

  it('uses 5 confirmations and BaseScan links on 84532', async () => {
    await ctx.close();
    ctx = await setup({ chainId: 84532 });
    const inv = await createInvoice(ctx);
    expect(inv.chainId).toBe(84532);
    const buyer = ctx.buyer(inv);
    await payFlow(ctx, inv, buyer);
    await mine(ctx, 4);
    expect((await status(buyer, inv.id)).confirmations).toEqual({ current: 4, required: 5 });
    await mine(ctx, 1);
    expect((await status(buyer, inv.id)).state).toBe('PAID');
    const d = await assertAllShapes(inv);
    expect(d.summary.explorerUrl).toMatch(/^https:\/\/sepolia\.basescan\.org\/tx\/0x/);
  });

  it('computeUserOpHash is stable for the same op', async () => {
    const inv = await createInvoice(ctx);
    const buyer = ctx.buyer(inv);
    const { attempt } = await buyer.startAttempt(inv.id, { sender: BUYER, chainId: inv.chainId });
    const sp = await buyer.sponsor(sponsorBody(inv, attempt, 'final'));
    const op = signedOp(inv, sp);
    expect(computeUserOpHash(op, ctx.store.chain)).toBe(computeUserOpHash({ ...op }, ctx.store.chain));
  });
});
