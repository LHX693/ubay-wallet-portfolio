/**
 * Timer-mode mock API (pnpm demo:mock): no chain. Scenarios are chosen in the merchant's Demo controls
 * drawer (sent as X-Mock-Scenario when the shop creates the invoice). The wallet is offline and shows a
 * labelled placeholder ("MOCK") account; it still builds and signs a real v0.8 UserOperation offline.
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Browser } from '@playwright/test';
import {
  ROOT, SHOP, createInvoiceFromShop, demoBuyer, expectNoHorizontalScroll, fulfillmentCount, merchantDetail, shoot, trackApi,
} from './helpers';

test.describe.configure({ mode: 'serial' });
const evidence: Record<string, unknown> = {};
test.afterAll(() => {
  mkdirSync(resolve(ROOT, 'e2e/reports'), { recursive: true });
  writeFileSync(resolve(ROOT, 'e2e/reports/mock-evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`);
});

async function payWithScenario(browser: Browser, scenario: string) {
  const buyer = demoBuyer(true);
  const ctx = await browser.newContext();
  const shop = await ctx.newPage();
  await shop.setViewportSize({ width: 1280, height: 800 });
  const wallet = await ctx.newPage();
  await wallet.setViewportSize({ width: 390, height: 844 });
  const calls = trackApi(wallet);
  const { invoiceId, walletUrl } = await createInvoiceFromShop(shop, { expectBuyer: buyer.account, scenario });
  await wallet.goto(walletUrl);
  await expect(wallet.locator('.ubay-amount--hero')).toHaveAttribute('aria-label', 'Amount 10.00 DEMOUSD');
  await wallet.getByRole('button', { name: 'Sign & Pay' }).click();
  return { ctx, shop, wallet, calls, invoiceId };
}

test('E2E-3a underpaid -> Needs review, no fulfillment', async ({ browser }) => {
  const { ctx, shop, wallet, calls, invoiceId } = await payWithScenario(browser, 'underpaid');
  await expect(wallet.getByRole('heading', { name: 'Payment received – merchant is reviewing' })).toBeVisible({ timeout: 60_000 });
  await expect(wallet.getByRole('heading', { name: 'Paid' })).toHaveCount(0);
  await expectNoHorizontalScroll(wallet);
  await shoot(wallet, 'wallet-needs-review');

  await shop.bringToFront();
  await expect(shop.locator('.status-panel')).toContainText('Payment under review – no action needed');
  await expect(shop.getByTestId('fulfillment-unlocked')).toHaveCount(0);

  const d = await merchantDetail(invoiceId);
  expect(d.invoice.state).toBe('NEEDS_REVIEW');
  expect(d.summary).toMatchObject({ reviewReason: 'UNDERPAID', expectedAmount: '10000000', verifiedAmount: '9900000', difference: '-100000', fulfilled: false });
  expect(d.fulfillment).toBeNull();
  expect(await fulfillmentCount(invoiceId)).toBe(0);

  await shop.goto(`${SHOP}/merchant`);
  const row = shop.locator('tr', { has: shop.getByRole('link', { name: `Invoice ${invoiceId}` }) });
  await expect(row.locator('td[data-label="State"]')).toHaveText('Needs review');
  await expect(row.locator('td[data-label="Verified"]')).toHaveText('9.90');
  await expect(row.locator('td[data-label="Difference"]')).toContainText('−0.10');
  await expect(row.locator('td[data-label="Fulfillment"]')).not.toContainText('unlocked');
  await shop.goto(`${SHOP}/merchant/invoices/${invoiceId}`);
  await expect(shop.getByText(/Fulfillment: none|manual review/i).first()).toBeVisible();
  await shoot(shop, 'merchant-invoice-detail-review');
  evidence.underpaid = { invoiceId, state: d.invoice.state, reviewReason: d.summary.reviewReason, difference: d.summary.difference, calls };
  await ctx.close();
});

test('E2E-3b second_payment -> stays Paid, extra payment flagged, one fulfillment', async ({ browser }) => {
  const { ctx, shop, wallet, invoiceId } = await payWithScenario(browser, 'second_payment');
  await expect(wallet.getByRole('heading', { name: 'Paid', exact: true })).toBeVisible({ timeout: 60_000 });

  await expect.poll(async () => (await merchantDetail(invoiceId)).transfers.map((t) => t.classification), { timeout: 30_000 })
    .toContain('DUPLICATE_AFTER_PAID');
  const d = await merchantDetail(invoiceId);
  expect(d.invoice.state).toBe('PAID');
  expect(d.summary.exceptions).toContain('DUPLICATE_AFTER_PAID');
  expect(await fulfillmentCount(invoiceId)).toBe(1);

  await shop.bringToFront();
  await shop.goto(`${SHOP}/merchant`);
  const row = shop.locator('tr', { has: shop.getByRole('link', { name: `Invoice ${invoiceId}` }) });
  await expect(row.locator('td[data-label="State"]')).toHaveText('Paid');
  await expect(row.locator('td[data-label="Exceptions"]')).not.toHaveText('—');
  await expect(row.locator('td[data-label="Fulfillment"]')).toHaveText('Fictional item unlocked');
  await shoot(shop, 'merchant-dashboard-flagged');
  await shop.goto(`${SHOP}/merchant/invoices/${invoiceId}`);
  await expect(shop.getByText('Extra payment (flagged)').first()).toBeVisible();
  await shoot(shop, 'merchant-invoice-detail-extra-payment');
  evidence.second_payment = { invoiceId, state: d.invoice.state, transfers: d.transfers.map((t) => t.classification), fulfillments: 1 };
  await ctx.close();
});

test('E2E-3c sponsor_denied -> clear error, nothing signed or submitted', async ({ browser }) => {
  const { ctx, wallet, calls, invoiceId } = await payWithScenario(browser, 'sponsor_denied');
  const err = wallet.getByRole('alert').filter({ hasText: 'Payment not sponsored' });
  await expect(err).toBeVisible({ timeout: 30_000 });
  await expect(err).toContainText('Nothing was sent and you were not charged.');
  await expect(wallet.getByText('Code: SPONSOR_DENIED_CALLDATA')).toBeVisible();
  await expect(wallet.getByRole('button', { name: 'Back to merchant' })).toBeVisible();
  await expect(wallet.getByRole('button', { name: /Try again|Sign & Pay/ })).toHaveCount(0);
  await expect(wallet.getByText(/pay gas yourself/i)).toHaveCount(0);
  await expectNoHorizontalScroll(wallet);
  await shoot(wallet, 'wallet-error-sponsor-denied');

  expect(calls.filter((c) => c.includes('/submit'))).toHaveLength(0);
  expect(calls.filter((c) => c === 'PATCH /attempts/:attempt signed')).toHaveLength(0);
  const d = await merchantDetail(invoiceId);
  expect(d.invoice.state).toBe('AWAITING_PAYMENT');
  expect(d.attempts.map((a) => a.state)).toEqual(['REJECTED_SPONSORSHIP']);
  evidence.sponsor_denied = { invoiceId, invoiceState: d.invoice.state, attempts: d.attempts.map((a) => a.state), calls };
  await ctx.close();
});
