/**
 * Demo seed (MOCK_SEED=demo, `pnpm demo:mock`, POST /__mock/reset {seed:"demo"}): about a week of believable
 * history for "Demo Shop", so the prototype is not empty when it opens. Timer mode only.
 *
 * Every invoice is built through the store's own methods (createInvoice, startAttempt, sponsor, patchAttempt,
 * submit, mine, injectTransfer, tick) on a back-dated seed clock, so state machines, the audit trail, the
 * one-open-attempt rule and the single fulfillment per invoice are the same as for a live invoice. Ids, hashes,
 * addresses, checkout tokens and unlock codes come from a fixed byte stream: the same seed and start time give
 * the same data. Seeded hashes and addresses start with 0x5eed so they are obviously fake. No keys exist.
 */
import {
  CreateInvoiceRequestSchema,
  PatchAttemptRequestSchema,
  SponsorRequestSchema,
  toBaseUnits,
  type Address,
  type InvoiceId,
  type InvoiceState,
  type SponsorResponse,
} from '@ubay/shared';
import { HttpError, type MockStore, type SeedControl } from './store.js';
import type { MockScenario } from './scenarios.js';

export const SEED_NAMES = ['demo'] as const;
export type SeedName = (typeof SEED_NAMES)[number];

/** Fixed byte-stream seed: change the version suffix only when the seeded story changes on purpose. */
export const DEMO_SEED = 'ubay-demo-seed-v1';
/** Same placeholder the merchant app's "Use demo buyer" fills when VITE_DEMO_BUYER_ADDRESS is unset. */
export const DEMO_SEED_FALLBACK_BUYER = `0x${'b0'.repeat(20)}` as Address;
/** The seeded CONFIRMING invoice is held this long after startup, then the block timer confirms it to PAID. */
export const SEED_CONFIRMING_HOLD_S = 20;

/** The merchant app's fictional catalog (apps/merchant/src/features/shop/catalog.ts). */
const ITEMS = {
  lantern: { sku: 'dt-lantern', name: 'Dream Town Lantern', amount: '10000000' },
  badge: { sku: 'dt-badge', name: 'Golden Badge', amount: '2500000' },
  key: { sku: 'dt-key', name: 'Old Town Key', amount: '25000000' },
} as const;
type ItemKey = keyof typeof ITEMS;

export type SeedCase =
  | 'PAID'
  | 'PAID_WITH_WRONG_TOKEN'
  | 'PAID_DUPLICATE'
  | 'PAID_AFTER_SPONSOR_REJECTED'
  | 'PAID_AFTER_REVERT'
  | 'AWAITING'
  | 'CONFIRMING'
  | 'UNDERPAID'
  | 'OVERPAID'
  | 'LATE'
  | 'EXPIRED';

export interface SeededInvoice {
  id: InvoiceId;
  sku: string;
  item: string;
  case: SeedCase;
  /** State right after seeding (CONFIRMING turns PAID SEED_CONFIRMING_HOLD_S after startup). */
  state: InvoiceState;
  /** Checkout link for the invoices that can still be paid from the wallet. */
  checkoutUrl: string | null;
}

export interface SeedOptions {
  /** The demo buyer's smart account (the wallet's account in `pnpm demo:mock`). */
  buyer?: Address | undefined;
}

const H = 3600;
const D = 24 * H;

/** Oldest first; `ago` = seconds before startup the invoice was created. */
const PLAN: ReadonlyArray<{ ago: number; item: ItemKey; case: SeedCase }> = [
  { ago: 6 * D + 20 * H + 12 * 60, item: 'lantern', case: 'PAID' },
  { ago: 6 * D + 3 * H + 41 * 60, item: 'badge', case: 'PAID_WITH_WRONG_TOKEN' },
  { ago: 5 * D + 6 * H + 5 * 60, item: 'key', case: 'EXPIRED' },
  { ago: 4 * D + 22 * H + 30 * 60, item: 'lantern', case: 'UNDERPAID' },
  { ago: 4 * D + 8 * H + 17 * 60, item: 'lantern', case: 'PAID_AFTER_SPONSOR_REJECTED' },
  { ago: 3 * D + 19 * H + 2 * 60, item: 'badge', case: 'PAID' },
  { ago: 3 * D + 2 * H + 48 * 60, item: 'lantern', case: 'OVERPAID' },
  { ago: 2 * D + 14 * H + 9 * 60, item: 'key', case: 'PAID_AFTER_REVERT' },
  { ago: 2 * D + 1 * H + 33 * 60, item: 'badge', case: 'PAID_DUPLICATE' },
  { ago: 1 * D + 9 * H + 26 * 60, item: 'key', case: 'LATE' },
  { ago: 19 * H + 4 * 60, item: 'lantern', case: 'PAID' },
  { ago: 7 * 60, item: 'lantern', case: 'AWAITING' },
  { ago: 3 * 60 + 20, item: 'badge', case: 'CONFIRMING' },
  { ago: 75, item: 'key', case: 'AWAITING' },
];

const GAS = {
  callGasLimit: '0x186a0',
  verificationGasLimit: '0x186a0',
  preVerificationGas: '0xc350',
  maxFeePerGas: '0x3b9aca00',
  maxPriorityFeePerGas: '0x3b9aca00',
} as const;

const DELTA = 100_000n; // 0.10 DEMOUSD

export function isSeedName(v: unknown): v is SeedName {
  return typeof v === 'string' && (SEED_NAMES as readonly string[]).includes(v);
}

/** MOCK_SEED: unset / "" / "none" → no seed; "demo" → demo seed. */
export function parseSeedName(v: string | undefined): SeedName | undefined {
  const s = v?.trim();
  if (!s || s === 'none') return undefined;
  if (!isSeedName(s)) throw new Error(`MOCK_SEED must be unset, "none" or "demo" (got ${JSON.stringify(s)})`);
  return s;
}

/** Reset the store and fill it with the demo history. Returns the seeded invoices, oldest first. */
export async function seedDemo(store: MockStore, opts: SeedOptions = {}): Promise<SeededInvoice[]> {
  const buyer = (opts.buyer ?? DEMO_SEED_FALLBACK_BUYER).toLowerCase() as Address;
  const startNow = store.opts.clock.nowSeconds();
  const first = PLAN[0]!;
  return store.withSeed(DEMO_SEED, startNow - first.ago - 60, async (ctl) => {
    const s = new Seeder(store, ctl, buyer, startNow);
    const out: SeededInvoice[] = [];
    for (const [i, p] of PLAN.entries()) out.push(await s.run(p.item, p.case, startNow - p.ago, i));
    return out;
  });
}

class Seeder {
  private nonce = 0n;
  /** Wrong-token transfer for an earlier PAID invoice, recorded a few hours after it was paid. */
  private pendingWrongToken: { invoiceId: InvoiceId; at: number } | null = null;

  constructor(
    private readonly store: MockStore,
    private readonly ctl: SeedControl,
    private readonly buyer: Address,
    private readonly startNow: number,
  ) {}

  async run(itemKey: ItemKey, c: SeedCase, t: number, index: number): Promise<SeededInvoice> {
    const { store, ctl } = this;
    this.flushPending(t);
    const item = ITEMS[itemKey];
    ctl.at(t);
    const live = c === 'AWAITING' || c === 'CONFIRMING';
    const created = store.createInvoice(
      CreateInvoiceRequestSchema.parse({
        // Same shape as the shop: `${sku}-${Date.now().toString(36)}`.
        externalRef: `${item.sku}-${(t * 1000 + ((index * 379) % 1000)).toString(36)}`,
        description: item.name,
        amount: item.amount,
        buyerAddress: this.buyer,
        ttlSeconds: live ? 3600 : 900,
      }),
      c === 'PAID_AFTER_REVERT' ? 'revert' : 'happy',
    );
    const id = created.id;

    switch (c) {
      case 'PAID':
        await this.pay(id, t + 38);
        break;
      case 'PAID_WITH_WRONG_TOKEN':
        await this.pay(id, t + 52);
        this.pendingWrongToken = { invoiceId: id, at: t + 3 * H + 14 * 60 };
        break;
      case 'PAID_DUPLICATE': {
        const end = await this.pay(id, t + 41);
        ctl.at(end + 26 * 60); // the buyer pays again from another app: flagged, still one fulfillment
        store.injectTransfer({ invoiceId: id });
        break;
      }
      case 'PAID_AFTER_SPONSOR_REJECTED': {
        const end = await this.pay(id, t + 35, { scenario: 'sponsor_denied' });
        await this.pay(id, end + 70, { scenario: 'happy' });
        break;
      }
      case 'PAID_AFTER_REVERT': {
        const end = await this.pay(id, t + 44); // invoice scenario "revert": attempt #1 reverts
        await this.pay(id, end + 95);
        break;
      }
      case 'UNDERPAID':
      case 'OVERPAID': {
        // A direct transfer from the buyer's account (address scanner), not a sponsored op: the paymaster
        // only ever signs the exact invoice amount.
        ctl.at(t + 4 * 60 + 12);
        const amt = BigInt(item.amount) + (c === 'OVERPAID' ? DELTA : -DELTA);
        store.injectTransfer({ invoiceId: id, amount: toBaseUnits(amt) });
        break;
      }
      case 'LATE': {
        // The invoice expired unpaid; 14 minutes later the buyer sent the exact amount directly. A sponsored op
        // cannot land this late (the paymaster window ends at expiresAt + grace), so this is a scanner transfer.
        const inv = store.getInvoiceRec(id);
        ctl.at(inv.expiresAt + 7);
        store.tick();
        ctl.at(inv.expiresAt + 14 * 60 + 31);
        store.injectTransfer({ invoiceId: id });
        break;
      }
      case 'EXPIRED': {
        const inv = store.getInvoiceRec(id);
        ctl.at(inv.expiresAt + 7);
        store.tick();
        break;
      }
      case 'CONFIRMING': {
        const att = await this.payUntilSubmitted(id, t + 50);
        if (!att) throw new Error('seed: CONFIRMING attempt was not submitted');
        ctl.holdInclusion(att, this.startNow + SEED_CONFIRMING_HOLD_S);
        break;
      }
      case 'AWAITING':
        break;
    }

    const inv = store.getInvoiceRec(id);
    return {
      id,
      sku: item.sku,
      item: item.name,
      case: c,
      state: inv.state,
      checkoutUrl: inv.state === 'AWAITING_PAYMENT' ? created.checkoutUrl : null,
    };
  }

  private flushPending(before: number): void {
    const p = this.pendingWrongToken;
    if (!p || p.at > before) return;
    this.pendingWrongToken = null;
    this.ctl.at(p.at);
    // Same buyer and receiving address, but another (fictional) token contract: unmatched, invoice unchanged.
    this.store.injectTransfer({ invoiceId: p.invoiceId, token: this.ctl.address() });
  }

  /**
   * Wallet flow through the store: attempt → stub + final sponsorship → signed → submit, then mine until the
   * attempt resolves. Returns the seed time at the end.
   */
  private async pay(id: InvoiceId, t: number, o: { scenario?: MockScenario } = {}): Promise<number> {
    const attemptId = await this.payUntilSubmitted(id, t, o.scenario);
    if (attemptId === null) return this.ctl.now();
    return this.confirm(id, this.ctl.now() + 2);
  }

  /** Returns the attempt id once SUBMITTED, or null when sponsorship was rejected. */
  private async payUntilSubmitted(id: InvoiceId, t: number, scenario?: MockScenario): Promise<string | null> {
    const { store, ctl } = this;
    const chainId = store.chain.id;
    ctl.at(t);
    const { attempt } = store.startAttempt(id, { sender: this.buyer, chainId }, scenario);
    const inv = store.getInvoiceRec(id);
    const callData = store.expectedCallData(inv);
    const nonce = `0x${this.nonce.toString(16)}` as const;
    const sponsorReq = (mode: 'stub' | 'final') =>
      SponsorRequestSchema.parse({
        invoiceId: id,
        attemptId: attempt.id,
        mode,
        entryPoint: store.chain.entryPoint,
        chainId,
        userOperation: { sender: this.buyer, nonce, callData, ...GAS },
      });
    ctl.at(t + 3);
    await store.sponsor(sponsorReq('stub'), undefined);
    ctl.at(t + 6);
    let sp: SponsorResponse;
    try {
      sp = await store.sponsor(sponsorReq('final'), undefined);
    } catch (e) {
      if (e instanceof HttpError && e.status === 403) return null; // REJECTED_SPONSORSHIP, nothing signed
      throw e;
    }
    ctl.at(t + 14);
    const userOp = {
      sender: this.buyer,
      nonce,
      callData,
      ...GAS,
      paymaster: sp.paymaster,
      paymasterVerificationGasLimit: sp.paymasterVerificationGasLimit,
      paymasterPostOpGasLimit: sp.paymasterPostOpGasLimit,
      paymasterData: sp.paymasterData,
      signature: `0x${'5eed'.repeat(32)}1b`,
    };
    store.patchAttempt(attempt.id, PatchAttemptRequestSchema.parse({ event: 'signed', userOp, userOpHash: ctl.hash() }));
    ctl.at(t + 15);
    await store.submit(attempt.id);
    return attempt.id;
  }

  /** Mine one block every 2 s (from `t`) until the invoice's open attempt resolves. */
  private async confirm(id: InvoiceId, t: number): Promise<number> {
    const { store, ctl } = this;
    let now = t;
    for (let i = 0; i < 20; i++) {
      ctl.at(now);
      store.mine(1);
      const att = store.getInvoice(id).attempt;
      if (att && att.resolvedAt !== null) {
        if (att.includedBlockNumber !== null) this.nonce += 1n; // an included op uses the nonce, reverted or not
        return now;
      }
      now += 2;
    }
    throw new Error(`seed: attempt for ${id} did not resolve`);
  }
}
