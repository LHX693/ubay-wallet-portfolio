import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { createPublicClient, erc20Abi, http, type Address } from 'viem';
import { anvil } from 'viem/chains';

const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(HERE, '../..');
export const SHOTS = resolve(ROOT, 'docs/screenshots');
export const API = `http://127.0.0.1:${process.env.API_PORT || 8788}`;
export const WALLET = 'http://localhost:5173';
export const SHOP = 'http://localhost:5174';
export const MERCHANT_KEY = 'demo_merchant_key';
export const RPC = 'http://127.0.0.1:8545';

export function simState(): { addresses: { demoUSD: Address; paymaster: Address; entryPoint: Address }; startedAt: string } {
  return JSON.parse(readFileSync(resolve(ROOT, 'sim/.state/sim.json'), 'utf8'));
}

export function demoBuyer(mock: boolean): { account: Address; owner?: Address } {
  const f = resolve(ROOT, 'sim/.state', mock ? 'demo-buyer-mock.json' : 'demo-buyer.json');
  return JSON.parse(readFileSync(f, 'utf8'));
}

export const chain = createPublicClient({ chain: anvil, transport: http(RPC) });

export async function demoUsdBalance(who: Address): Promise<bigint> {
  return chain.readContract({ address: simState().addresses.demoUSD, abi: erc20Abi, functionName: 'balanceOf', args: [who] });
}

export async function rpc(method: string, params: unknown[] = []): Promise<unknown> {
  const res = await fetch(RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const j = (await res.json()) as { result?: unknown; error?: { message: string } };
  if (j.error) throw new Error(j.error.message);
  return j.result;
}

/** Freeze / resume anvil's 1 s interval mining (holds an invoice in CONFIRMING deterministically). */
export const pauseMining = () => rpc('evm_setIntervalMining', [0]);
export const resumeMining = () => rpc('evm_setIntervalMining', [1]);
/**
 * Mines exactly one block once Alto's bundle tx is in anvil's pool (submit returns when Alto accepted
 * the op; Alto sends its bundle transaction a moment later). Mining earlier would produce an empty block.
 */
export async function mineOne(): Promise<void> {
  await expect
    .poll(async () => {
      const st = (await rpc('txpool_status')) as { pending: string | number };
      return Number(st.pending);
    }, { timeout: 30_000, intervals: [200] })
    .toBeGreaterThan(0);
  await rpc('anvil_mine', ['0x1']);
}

/** Records every distinct h1 text the page shows, in order (survives within one document). */
export async function recordHeadings(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __h1s?: string[] };
    w.__h1s = [];
    const grab = () => {
      for (const h of document.querySelectorAll('h1')) {
        const t = (h.textContent ?? '').trim();
        if (t && w.__h1s![w.__h1s!.length - 1] !== t) w.__h1s!.push(t);
      }
    };
    grab();
    new MutationObserver(grab).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
}
export const headingsSeen = (page: Page): Promise<string[]> =>
  page.evaluate(() => (window as unknown as { __h1s?: string[] }).__h1s ?? []);

export interface MerchantDetail {
  invoice: { id: string; state: string; amount: string; receivingAddress: Address; paidTxHash: string | null };
  summary: { expectedAmount: string; verifiedAmount: string | null; difference: string | null; attempts: number; exceptions: string[]; fulfilled: boolean; reviewReason: string | null };
  attempts: Array<{ id: string; state: string; userOpHash: string | null; bundleTxHash?: string | null; txHash?: string | null }>;
  transfers: Array<{ classification: string; amount: string; txHash: string }>;
  fulfillment: { id: string; data: Record<string, unknown> } | null;
}

export async function merchantDetail(id: string): Promise<MerchantDetail> {
  const res = await fetch(`${API}/merchant/invoices/${id}`, { headers: { authorization: `Bearer ${MERCHANT_KEY}` } });
  expect(res.ok, `GET /merchant/invoices/${id} -> ${res.status}`).toBe(true);
  return (await res.json()) as MerchantDetail;
}

/** Fulfillments recorded by the API for an invoice (mock-only introspection route). */
export async function fulfillmentCount(invoiceId: string): Promise<number> {
  const s = (await (await fetch(`${API}/__mock/state`)).json()) as { fulfillments: Array<{ invoiceId: string }> };
  return s.fulfillments.filter((f) => f.invoiceId === invoiceId).length;
}

/** Full-page screenshots at 390 px (phone) and 1280 px (desktop) -> docs/screenshots/<name>-<w>.png. */
export async function shoot(page: Page, name: string): Promise<void> {
  mkdirSync(SHOTS, { recursive: true });
  const original = page.viewportSize();
  for (const [w, h] of [[390, 844], [1280, 800]] as const) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(250);
    await page.screenshot({ path: resolve(SHOTS, `${name}-${w}.png`), fullPage: true });
  }
  if (original) await page.setViewportSize(original);
}

/** No horizontal page scroll (DESIGN_QA §9) at the current viewport. */
export async function expectNoHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, 'horizontal overflow in px').toBeLessThanOrEqual(0);
}

/**
 * Shop -> "Use demo buyer" -> "Pay with Ubay Wallet" on the 10.00 DEMOUSD item -> checkout page.
 * Optionally picks a mock scenario in the Demo controls drawer first. Returns invoice id + wallet URL.
 */
export async function createInvoiceFromShop(shop: Page, opts: { expectBuyer: string; scenario?: string; shot?: boolean }) {
  await shop.goto(`${SHOP}/shop`);
  await expect(shop.getByRole('heading', { name: 'Demo Shop', level: 1 })).toBeVisible();
  if (opts.scenario) {
    await shop.getByRole('button', { name: /Demo controls/ }).click();
    await shop.getByLabel('Scenario for the next invoice').selectOption(opts.scenario);
    await shop.getByRole('button', { name: /Demo controls/ }).click();
  }
  await shop.getByRole('button', { name: 'Use demo buyer' }).click();
  await expect(shop.getByLabel('Buyer smart-account address')).toHaveValue(opts.expectBuyer);
  if (opts.shot) await shoot(shop, 'merchant-shop');
  const lantern = shop.locator('li.product', { hasText: 'Dream Town Lantern' });
  await expect(lantern).toContainText('10.00');
  await lantern.getByRole('button', { name: 'Pay with Ubay Wallet' }).click();
  await shop.waitForURL(/\/checkout\/inv_/);
  const invoiceId = shop.url().split('/checkout/')[1]!.split(/[?#]/)[0]!;
  const open = shop.getByRole('link', { name: 'Open in Ubay Wallet' });
  await expect(open).toBeVisible();
  const walletUrl = (await open.getAttribute('href'))!;
  expect(walletUrl).toMatch(new RegExp(`^${WALLET}/pay/${invoiceId}#`));
  return { invoiceId, walletUrl };
}

/** Records buyer-API calls made by a page (survives reloads). */
export function trackApi(page: Page) {
  const calls: string[] = [];
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (u.port !== new URL(API).port || !['localhost', '127.0.0.1'].includes(u.hostname)) return;
    const path = u.pathname;
    if (r.method() === 'GET') return;
    let tag = `${r.method()} ${path.replace(/att_[0-9A-Za-z]+/, ':attempt').replace(/inv_[0-9A-Za-z]+/, ':invoice')}`;
    if (r.method() === 'PATCH') {
      try { tag += ` ${(JSON.parse(r.postData() ?? '{}') as { event?: string }).event ?? ''}`; } catch { /* ignore */ }
    }
    if (path === '/sponsor') {
      try { tag += ` ${(JSON.parse(r.postData() ?? '{}') as { mode?: string }).mode ?? ''}`; } catch { /* ignore */ }
    }
    calls.push(tag.trim());
  });
  return calls;
}
