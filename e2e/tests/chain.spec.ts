/**
 * Real local chain (pnpm demo): anvil 31337 + Alto + VerifyingPaymaster, mock API in chain mode
 * (real /sponsor signatures, real eth_sendUserOperation, depth-2 verification by the poller).
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import {
  ROOT, SHOP, WALLET, chain, createInvoiceFromShop, demoBuyer, demoUsdBalance, expectNoHorizontalScroll,
  fulfillmentCount, headingsSeen, merchantDetail, mineOne, pauseMining, recordHeadings, resumeMining, shoot, simState, trackApi,
} from './helpers';

const TEN = 10_000_000n;
const evidence: Record<string, unknown> = {};

test.describe.configure({ mode: 'serial' });

test.afterAll(() => {
  mkdirSync(resolve(ROOT, 'e2e/reports'), { recursive: true });
  writeFileSync(resolve(ROOT, 'e2e/reports/chain-evidence.json'), `${JSON.stringify(evidence, null, 2)}\n`);
});

test('E2E-1 happy path on the local chain: shop -> wallet -> Paid -> dashboard, verified on-chain', async ({ browser }) => {
  const buyer = demoBuyer(false);
  const ctx = await browser.newContext();
  const shop = await ctx.newPage();
  await shop.setViewportSize({ width: 1280, height: 800 });
  const wallet = await ctx.newPage();
  await wallet.setViewportSize({ width: 390, height: 844 });
  const calls = trackApi(wallet);

  // Wallet home: real counterfactual address (same as the seeded account), balance from chain, 0 ETH.
  await wallet.goto(`${WALLET}/`);
  await expect(wallet.getByLabel('Smart account address').first()).toHaveAttribute('title', buyer.account);
  await expect(wallet.locator('.ubay-amount--hero')).toHaveAttribute('aria-label', /DEMOUSD/);
  await expect(wallet.getByText(/^0 ETH/)).toBeVisible();
  await expect(wallet.getByText('MOCK')).toHaveCount(0);
  await expectNoHorizontalScroll(wallet);
  await shoot(wallet, 'wallet-home');

  const buyerBefore = await demoUsdBalance(buyer.account);
  expect(buyerBefore).toBeGreaterThanOrEqual(TEN);

  // Merchant: create the invoice for the demo buyer.
  const { invoiceId, walletUrl } = await createInvoiceFromShop(shop, { expectBuyer: buyer.account, shot: true });
  await expect(shop.locator('.status-panel')).toContainText('Awaiting payment');
  await shoot(shop, 'merchant-checkout-awaiting');
  const receiving = (await merchantDetail(invoiceId)).invoice.receivingAddress;
  expect(await demoUsdBalance(receiving)).toBe(0n);

  // Wallet review.
  await wallet.goto(walletUrl);
  await expect(wallet.getByRole('heading', { name: 'Pay Demo Shop' })).toBeVisible();
  await expect(wallet.locator('.ubay-amount--hero')).toHaveAttribute('aria-label', 'Amount 10.00 DEMOUSD');
  await expect(wallet.getByText('Sponsored by Ubay – you pay 0 ETH')).toBeVisible();
  const pay = wallet.getByRole('button', { name: 'Sign & Pay' });
  await expect(pay).toBeEnabled();
  await expectNoHorizontalScroll(wallet);
  await shoot(wallet, 'wallet-review');

  // Sign & Pay -> Submitted -> Confirming 1/2 -> Paid. With 1 s blocks and depth 2 the CONFIRMING window
  // (~2 s) is shorter than the wallet's 3 s poll, so mining is paused before signing and blocks are
  // mined one at a time: the op is real and included by Alto, we only control *when* blocks appear.
  await recordHeadings(wallet);
  await pauseMining();
  try {
    await pay.click();
    await expect(wallet.getByRole('heading', { name: 'Submitted – waiting to be included' })).toBeVisible({ timeout: 60_000 });
    await shoot(wallet, 'wallet-submitted');
    await mineOne();
    await expect(wallet.getByRole('heading', { name: 'Confirming payment… 1/2' })).toBeVisible({ timeout: 30_000 });
    await expect(wallet.getByRole('progressbar', { name: /Confirmations 1 of 2/ })).toBeVisible();
    await shoot(wallet, 'wallet-confirming');
    await shop.bringToFront();
    await expect(shop.locator('.status-panel')).toContainText('Confirming 1/2', { timeout: 30_000 });
    await expect(shop.getByTestId('fulfillment-unlocked')).toHaveCount(0);
    await shoot(shop, 'merchant-checkout-confirming');
    await wallet.bringToFront();
    expect((await merchantDetail(invoiceId)).invoice.state).toBe('CONFIRMING');
  } finally {
    await resumeMining();
  }

  await expect(wallet.getByRole('heading', { name: 'Paid', exact: true })).toBeVisible({ timeout: 90_000 });
  const seen = await headingsSeen(wallet);
  const firstPaid = seen.indexOf('Paid');
  expect(seen.slice(0, firstPaid)).toEqual(expect.arrayContaining(['Submitted – waiting to be included', 'Confirming payment… 1/2']));
  expect(seen.slice(0, firstPaid).filter((h) => /paid|complete|success/i.test(h))).toEqual([]);
  await expect(wallet.getByText('Ubay (sponsor) – you paid 0 ETH')).toBeVisible();
  await expect(wallet.getByText('Demo Shop confirmed your payment.')).toBeVisible();
  await expectNoHorizontalScroll(wallet);
  await shoot(wallet, 'wallet-receipt');

  // One signature, one submit, no ETH path.
  expect(calls.filter((c) => c === 'PATCH /attempts/:attempt signed')).toHaveLength(1);
  expect(calls.filter((c) => c === 'POST /attempts/:attempt/submit')).toHaveLength(1);

  // Merchant checkout: Paid + unlock code.
  await shop.bringToFront();
  await expect(shop.locator('.status-panel')).toContainText('Paid – Dream Town Lantern unlocked', { timeout: 30_000 });
  await expect(shop.getByTestId('fulfillment-unlocked')).toContainText(/Unlock code \S+/);
  await shoot(shop, 'merchant-checkout-paid');

  // Dashboard: expected 10.00, verified 10.00, difference 0.00, one fulfillment.
  await shop.goto(`${SHOP}/merchant`);
  const row = shop.locator('tr', { has: shop.getByRole('link', { name: `Invoice ${invoiceId}` }) });
  await expect(row.locator('td[data-label="State"]')).toHaveText('Paid');
  await expect(row.locator('td[data-label="Expected"]')).toHaveText('10.00');
  await expect(row.locator('td[data-label="Verified"]')).toHaveText('10.00');
  await expect(row.locator('td[data-label="Difference"]')).toHaveText('0.00');
  await expect(row.locator('td[data-label="Attempts"]')).toHaveText('1');
  await expect(row.locator('td[data-label="Fulfillment"]')).toHaveText('Fictional item unlocked');
  await shoot(shop, 'merchant-dashboard');

  await row.getByRole('link', { name: `Invoice ${invoiceId}` }).click();
  await expect(shop).toHaveURL(new RegExp(`/merchant/invoices/${invoiceId}`));
  await expect(shop.getByRole('heading', { level: 1 })).toContainText('Invoice');
  await shoot(shop, 'merchant-invoice-detail');

  const d = await merchantDetail(invoiceId);
  expect(d.invoice.state).toBe('PAID');
  expect(d.summary).toMatchObject({ expectedAmount: '10000000', verifiedAmount: '10000000', difference: '0', fulfilled: true, attempts: 1 });
  expect(d.fulfillment).not.toBeNull();
  expect(await fulfillmentCount(invoiceId)).toBe(1);

  // On-chain truth: buyer -10, receiving +10, buyer account has 0 ETH, op succeeded with the Ubay paymaster.
  const buyerAfter = await demoUsdBalance(buyer.account);
  expect(buyerBefore - buyerAfter).toBe(TEN);
  expect(await demoUsdBalance(receiving)).toBe(TEN);
  expect(await chain.getBalance({ address: buyer.account })).toBe(0n);
  const txHash = d.invoice.paidTxHash as `0x${string}`;
  const receipt = await chain.getTransactionReceipt({ hash: txHash });
  expect(receipt.status).toBe('success');
  const head = await chain.getBlockNumber();
  expect(head - receipt.blockNumber + 1n).toBeGreaterThanOrEqual(2n);

  evidence.e2e1 = {
    invoiceId,
    userOpHash: d.attempts[0]?.userOpHash,
    txHash,
    blockNumber: Number(receipt.blockNumber),
    buyerAccount: buyer.account,
    buyerDemoUsdBefore: buyerBefore.toString(),
    buyerDemoUsdAfter: buyerAfter.toString(),
    receivingAddress: receiving,
    receivingDemoUsd: (await demoUsdBalance(receiving)).toString(),
    buyerAccountEthWei: (await chain.getBalance({ address: buyer.account })).toString(),
    paymaster: simState().addresses.paymaster,
    apiCalls: calls,
    walletHeadingsSeen: seen,
  };
  await ctx.close();
});

test('E2E-2 reload during Confirming resumes the same attempt (no second signature)', async ({ browser }) => {
  const buyer = demoBuyer(false);
  const ctx = await browser.newContext();
  const shop = await ctx.newPage();
  await shop.setViewportSize({ width: 1280, height: 800 });
  const wallet = await ctx.newPage();
  await wallet.setViewportSize({ width: 390, height: 844 });
  const calls = trackApi(wallet);

  const { invoiceId, walletUrl } = await createInvoiceFromShop(shop, { expectBuyer: buyer.account });
  await wallet.goto(walletUrl);
  await pauseMining();
  try {
    await wallet.getByRole('button', { name: 'Sign & Pay' }).click();
    await expect(wallet.getByRole('heading', { name: 'Submitted – waiting to be included' })).toBeVisible({ timeout: 60_000 });
    await mineOne();
    // Included at depth 1; the chain stays frozen while we reload mid-confirmation.
    await expect(wallet.getByRole('heading', { name: /Confirming payment… 1\/2/ })).toBeVisible({ timeout: 60_000 });
    const before = await merchantDetail(invoiceId);
    expect(before.invoice.state).toBe('CONFIRMING');
    expect(before.attempts).toHaveLength(1);
    const hash = before.attempts[0]!.userOpHash;
    expect(hash).toMatch(/^0x[0-9a-f]{64}$/);
    await wallet.reload();
    await expect(wallet.getByRole('heading', { name: /Confirming payment… 1\/2/ })).toBeVisible();
    await expect(wallet.getByRole('button', { name: 'Sign & Pay' })).toHaveCount(0);
    await expect(wallet.getByLabel('UserOperation hash').first()).toHaveAttribute('title', hash!);
    await wallet.waitForTimeout(3000);

    const mid = await merchantDetail(invoiceId);
    expect(mid.attempts).toHaveLength(1);
    expect(mid.attempts[0]!.id).toBe(before.attempts[0]!.id);
    expect(mid.attempts[0]!.userOpHash).toBe(hash);
  } finally {
    await resumeMining();
  }

  await expect(wallet.getByRole('heading', { name: 'Paid', exact: true })).toBeVisible({ timeout: 60_000 });
  const after = await merchantDetail(invoiceId);
  expect(after.attempts).toHaveLength(1);
  expect(after.invoice.state).toBe('PAID');
  expect(await fulfillmentCount(invoiceId)).toBe(1);
  expect(calls.filter((c) => c === 'PATCH /attempts/:attempt signed')).toHaveLength(1);
  expect(calls.filter((c) => c === 'POST /sponsor final')).toHaveLength(1);
  expect(calls.filter((c) => c === 'POST /attempts/:attempt/submit')).toHaveLength(1);

  evidence.e2e2 = {
    invoiceId,
    attemptId: after.attempts[0]!.id,
    userOpHash: after.attempts[0]!.userOpHash,
    txHash: after.invoice.paidTxHash,
    apiCallsAcrossReload: calls,
  };
  await ctx.close();
});
