/**
 * In-memory implementation of the Ubay API state machines (docs/sections/02 §2) with a fake chain.
 * Not a reference implementation for services/api: no SQLite, no real chain, no real signatures.
 */
import { EventEmitter } from 'node:events';
import { createHash, randomBytes } from 'node:crypto';
import {
  decodeFunctionData,
  encodeFunctionData,
  encodePacked,
  erc20Abi,
  keccak256,
  parseAbi,
  toHex,
  type Hex as ViemHex,
} from 'viem';
import { getUserOperationHash } from 'viem/account-abstraction';
import {
  INVOICE_GRACE_S,
  ATTEMPT_MIN_REMAINING_S,
  SPONSOR_DENY_INFO,
  UNMATCHED_CLASSIFICATIONS,
  explorerUrl,
  getChainConfig,
  isUnmatched,
  newAttemptId,
  newInvoiceId,
  toBaseUnits,
  toSignedBaseUnits,
  type Address,
  type Attempt,
  type AttemptId,
  type AttemptState,
  type AttemptSummary,
  type AuditEvent,
  type BaseUnits,
  type ChainConfig,
  type Clock,
  type CoreApiErrorCode,
  type CreateInvoiceRequestParsed,
  type CreateInvoiceResponse,
  type Fulfillment,
  type Hash,
  type HealthResponse,
  type Invoice,
  type InvoiceId,
  type InvoiceState,
  type InvoiceStatus,
  type MerchantInvoiceDetail,
  type MerchantInvoiceListResponse,
  type MerchantInvoiceSummary,
  type PatchAttemptRequest,
  type ReviewReason,
  type SignedUserOperation,
  type SponsorDenyCode,
  type SponsorRequestParsed,
  type SponsorResponse,
  type StartAttemptRequest,
  type SubmitAttemptResponse,
  type TestnetChainId,
  type TransferClassification,
  type TransferSource,
  type UnsignedUserOperation,
  type VerifiedTransfer,
} from '@ubay/shared';
import type { MockScenario } from './scenarios.js';

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: CoreApiErrorCode | SponsorDenyCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

function sponsorDeny(code: SponsorDenyCode, message: string, details?: Record<string, unknown>): HttpError {
  return new HttpError(SPONSOR_DENY_INFO[code].httpStatus, code, message, details);
}

export interface MockStoreOptions {
  chainId: TestnetChainId;
  confirmations?: number | undefined;
  entryPoint?: Address | undefined;
  tokenAddress?: Address | undefined;
  paymasterAddress?: Address | undefined;
  walletBaseUrl: string;
  merchantApiKey: string;
  merchantName: string;
  defaultScenario: MockScenario;
  clock: Clock;
  verifyUserOpHash: boolean;
  /** 'timer' (default): fake chain advanced by mine(). 'chain': real anvil/Alto, driven by ChainPoller. */
  mode?: 'timer' | 'chain' | undefined;
  /** Real paymaster signer (chain mode). Default: fake paymasterData. */
  paymasterProvider?: PaymasterProvider | undefined;
  /** Real bundler relay for POST /attempts/:id/submit (chain mode). */
  bundlerRelay?: BundlerRelay | undefined;
}

export interface PaymasterFieldsHex {
  paymaster: Address;
  paymasterData: ViemHex;
  paymasterVerificationGasLimit: ViemHex;
  paymasterPostOpGasLimit: ViemHex;
}

export interface PaymasterProvider {
  address: Address;
  stub(): PaymasterFieldsHex;
  /** Sign the final paymaster data. `op` has every gas field set (the signature covers them). */
  sign(op: Required<Pick<UnsignedUserOperation, 'sender' | 'nonce' | 'callData' | 'callGasLimit' | 'verificationGasLimit' | 'preVerificationGas' | 'maxFeePerGas' | 'maxPriorityFeePerGas'>> & Pick<UnsignedUserOperation, 'factory' | 'factoryData'>, window: { validUntil: number; validAfter: number }): Promise<PaymasterFieldsHex>;
}

export type BundlerSendResult =
  | { kind: 'accepted'; userOpHash: Hash }
  | { kind: 'rejected'; code: number; message: string }
  | { kind: 'timeout'; message: string };

export interface BundlerRelay {
  send(op: SignedUserOperation, entryPoint: Address): Promise<BundlerSendResult>;
}

export interface ChainTransferLog {
  token: Address;
  from: Address;
  to: Address;
  amount: BaseUnits;
  logIndex: number;
}

export const MOCK_MERCHANT_ID = 'mer_demo';
const SPONSOR_VALIDITY_S = 600;
const DROP_MARGIN_S = 60;
const PM_VERIFICATION_GAS = '0x186a0' as const; // 100_000
const PM_POSTOP_GAS = '0x0' as const;
const SCENARIO_DELTA = 100_000n; // 0.10 DEMOUSD

const simpleAccountAbi = parseAbi([
  'function execute(address dest, uint256 value, bytes func)',
  'function executeBatch((address target, uint256 value, bytes data)[] calls)',
]);

interface InvoiceRec {
  id: InvoiceId;
  merchantId: string;
  externalRef: string | null;
  description: string | null;
  state: InvoiceState;
  stateVersion: number;
  amount: BaseUnits;
  buyerAddress: Address;
  receivingAddress: Address;
  receivingIndex: number;
  checkoutToken: string;
  reviewReason: ReviewReason | null;
  paidTransferId: number | null;
  createdAt: number;
  expiresAt: number;
  graceSeconds: number;
  updatedAt: number;
  scenario: MockScenario;
  paidAtBlock: number | null;
  secondPaymentInjected: boolean;
}

interface Approval {
  ledgerId: number;
  paymaster: Address;
  paymasterData: ViemHex;
  validAfter: number;
  validUntil: number;
}

interface AttemptRec {
  id: AttemptId;
  invoiceId: InvoiceId;
  seq: number;
  state: AttemptState;
  stateVersion: number;
  sender: Address;
  userOp: SignedUserOperation | null;
  userOpHash: Hash | null;
  opNonce: BaseUnits | null;
  approval: Approval | null;
  sponsorCalls: number;
  sponsorDenyCode: SponsorDenyCode | null;
  submitStartedAt: number | null;
  submittedAtBlock: number | null;
  submitError: string | null;
  bundleTxHash: Hash | null;
  includedBlockNumber: number | null;
  includedBlockHash: Hash | null;
  resolvedAt: number | null;
  resolutionReason: string | null;
  createdAt: number;
  updatedAt: number;
  scenario: MockScenario;
  /** Seed only: the timer does not include this op before this block timestamp. */
  includeNotBefore: number | null;
}

interface Block {
  number: number;
  hash: Hash;
  timestamp: number;
}

export interface InjectTransferInput {
  invoiceId: InvoiceId;
  amount?: BaseUnits | undefined;
  from?: Address | undefined;
  token?: Address | undefined;
  to?: Address | undefined;
  /** Force a block timestamp after expiresAt + grace. */
  late?: boolean | undefined;
}

const lc = <T extends string>(a: T): T => a.toLowerCase() as T;

function derivedAddress(label: string): Address {
  return lc(`0x${keccak256(toHex(label)).slice(26)}` as Address);
}

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Every seeded address and hash starts with this marker so it is obviously fake (src/seed.ts). */
export const SEED_HEX_PREFIX = '5eed';

/** ULID from an explicit time (ms) and 10 random bytes (deterministic ids while seeding). */
function ulidFrom(timeMs: number, rnd: Buffer): string {
  let t = timeMs;
  let time = '';
  for (let i = 0; i < 10; i++) {
    time = CROCKFORD[t % 32] + time;
    t = Math.floor(t / 32);
  }
  let bits = 0n;
  for (const b of rnd.subarray(0, 10)) bits = (bits << 8n) | BigInt(b);
  let rand = '';
  for (let i = 0; i < 16; i++) {
    rand = CROCKFORD[Number(bits & 31n)] + rand;
    bits >>= 5n;
  }
  return time + rand;
}

/** Deterministic byte stream: sha256(seed:counter) blocks. */
function seededBytes(seed: string): (n: number) => Buffer {
  let counter = 0;
  return (n) => {
    const out: Buffer[] = [];
    let len = 0;
    while (len < n) {
      const block = createHash('sha256').update(`${seed}:${counter++}`).digest();
      out.push(block);
      len += block.length;
    }
    return Buffer.concat(out).subarray(0, n);
  };
}

/** Controls handed to the demo seed while MockStore.withSeed runs. */
export interface SeedControl {
  /** Move the seed clock (unix seconds). Must not go backwards or past the real clock. */
  at(t: number): void;
  now(): number;
  /** A deterministic, obviously fake address / 32-byte hash (0x5eed…). */
  address(): Address;
  hash(): Hash;
  /** Keep a SUBMITTED attempt out of the fake chain until block time >= `until` (live demo movement). */
  holdInclusion(attemptId: string, until: number): void;
}

export class MockStore {
  readonly events = new EventEmitter();
  readonly chain: ChainConfig;
  readonly token: { address: Address; symbol: string; decimals: number };
  readonly paymaster: Address;
  defaultScenario: MockScenario;

  private invoices = new Map<InvoiceId, InvoiceRec>();
  private tokens = new Map<string, InvoiceId>();
  private attempts = new Map<AttemptId, AttemptRec>();
  private transfers: Array<Omit<VerifiedTransfer, 'explorerUrl'>> = [];
  private fulfillments: Fulfillment[] = [];
  private audit: AuditEvent[] = [];
  private blocks: Block[] = [];
  private nextReceivingIndex = 0;
  private nextLedgerId = 1;
  /** Random per process so receiving addresses never repeat across mock restarts (matters in chain mode). */
  private readonly addressSalt = randomBytes(8).toString('hex');
  /** Entropy source; deterministic while seeding. */
  private rand: (n: number) => Buffer = randomBytes;
  /** Seed mode: back-dated clock (unix seconds) and deterministic ids, hashes and addresses. */
  private seed: { now: number; seq: number } | null = null;

  constructor(readonly opts: MockStoreOptions) {
    this.events.setMaxListeners(1000);
    this.chain = getChainConfig(opts.chainId, { confirmations: opts.confirmations, entryPoint: opts.entryPoint });
    this.token = {
      address: lc(opts.tokenAddress ?? derivedAddress('ubay-mock:DEMOUSD')),
      symbol: 'DEMOUSD',
      decimals: 6,
    };
    this.paymaster = lc(opts.paymasterAddress ?? derivedAddress('ubay-mock:paymaster'));
    this.defaultScenario = opts.defaultScenario;
    this.reset();
  }

  // -------------------------------------------------------------------------
  // housekeeping
  // -------------------------------------------------------------------------

  now(): number {
    return this.seed ? this.seed.now : this.opts.clock.nowSeconds();
  }

  private randomHash(): Hash {
    return this.seed ? `0x${SEED_HEX_PREFIX}${this.rand(30).toString('hex')}` : `0x${randomBytes(32).toString('hex')}`;
  }

  private seedAddress(): Address {
    return `0x${SEED_HEX_PREFIX}${this.rand(18).toString('hex')}`;
  }

  private unlockCode(): string {
    return `DT-${Array.from(this.rand(4), (x) => CROCKFORD[x % 32]).join('')}`;
  }

  private newInvoiceIdNow(): InvoiceId {
    return this.seed ? `inv_${this.seedUlid()}` : newInvoiceId();
  }

  private newAttemptIdNow(): AttemptId {
    return this.seed ? `att_${this.seedUlid()}` : newAttemptId();
  }

  /** Back-dated ULID (ms = seed time + a counter) so the merchant list keeps its newest-first order. */
  private seedUlid(): string {
    const s = this.seed!;
    return ulidFrom(s.now * 1000 + (s.seq++ % 1000), this.rand(10));
  }

  /**
   * Run `fn` in seed mode (src/seed.ts): the store is reset, its clock is replaced by a back-dated seed clock
   * starting at `startAt`, and every id, hash, address, checkout token and unlock code comes from a byte stream
   * derived from `seed`. Everything else goes through the normal store methods, so the usual invariants hold.
   * Timer mode only.
   */
  async withSeed<T>(seed: string, startAt: number, fn: (ctl: SeedControl) => Promise<T>): Promise<T> {
    if (this.opts.mode === 'chain') {
      throw new HttpError(400, 'VALIDATION_FAILED', 'The demo seed is timer-mode only (chain-mode invoices must be real on-chain)');
    }
    const realNow = this.opts.clock.nowSeconds();
    this.reset();
    this.rand = seededBytes(seed);
    this.seed = { now: startAt, seq: 0 };
    this.blocks = [{ number: 1, hash: this.randomHash(), timestamp: startAt }];
    const ctl: SeedControl = {
      at: (t) => {
        const s = this.seed!;
        if (t < s.now) throw new Error(`seed clock cannot go backwards (${t} < ${s.now})`);
        if (t > realNow) throw new Error('seed clock cannot pass the real clock');
        s.now = t;
      },
      now: () => this.seed!.now,
      address: () => this.seedAddress(),
      hash: () => this.randomHash(),
      holdInclusion: (attemptId, until) => {
        this.getAttemptRec(attemptId).includeNotBefore = until;
      },
    };
    try {
      return await fn(ctl);
    } finally {
      this.seed = null;
      this.rand = randomBytes;
      this.changed();
    }
  }

  reset(scenario?: MockScenario): void {
    this.invoices.clear();
    this.tokens.clear();
    this.attempts.clear();
    this.transfers = [];
    this.fulfillments = [];
    this.audit = [];
    this.nextReceivingIndex = 0;
    this.nextLedgerId = 1;
    this.blocks = [{ number: 1, hash: this.randomHash(), timestamp: this.now() }];
    if (scenario) this.defaultScenario = scenario;
    this.changed();
  }

  get head(): Block {
    return this.blocks[this.blocks.length - 1]!;
  }

  private changed(): void {
    this.events.emit('change');
  }

  private addAudit(
    actor: string,
    entityType: 'invoice' | 'attempt' | 'transfer' | 'sponsorship' | 'fulfillment',
    entityId: string,
    event: string,
    fromState: string | null = null,
    toState: string | null = null,
    data: Record<string, unknown> = {},
  ): void {
    this.audit.push({
      id: this.audit.length + 1,
      at: this.now(),
      actor,
      entityType,
      entityId,
      event,
      fromState,
      toState,
      correlationId: null,
      data,
    });
  }

  private setInvoiceState(inv: InvoiceRec, to: InvoiceState, actor: string, extra: Partial<InvoiceRec> = {}): void {
    const from = inv.state;
    Object.assign(inv, extra);
    inv.state = to;
    inv.stateVersion += 1;
    inv.updatedAt = this.now();
    this.addAudit(actor, 'invoice', inv.id, 'invoice.transition', from, to, extra.reviewReason ? { reviewReason: extra.reviewReason } : {});
  }

  private setAttemptState(att: AttemptRec, to: AttemptState, actor: string, data: Record<string, unknown> = {}): void {
    const from = att.state;
    att.state = to;
    att.stateVersion += 1;
    att.updatedAt = this.now();
    this.addAudit(actor, 'attempt', att.id, 'attempt.transition', from, to, data);
  }

  private resolveAttempt(att: AttemptRec, reason: string): void {
    att.resolvedAt = this.now();
    att.resolutionReason = reason;
    att.stateVersion += 1;
    att.updatedAt = this.now();
  }

  // -------------------------------------------------------------------------
  // lookups
  // -------------------------------------------------------------------------

  invoiceIdForToken(token: string): InvoiceId | undefined {
    return this.tokens.get(token);
  }

  getInvoiceRec(id: string): InvoiceRec {
    const inv = this.invoices.get(id as InvoiceId);
    if (!inv) throw new HttpError(404, 'INVOICE_NOT_FOUND', `Invoice ${id} not found`);
    return inv;
  }

  getAttemptRec(id: string): AttemptRec {
    const att = this.attempts.get(id as AttemptId);
    if (!att) throw new HttpError(404, 'ATTEMPT_NOT_FOUND', `Attempt ${id} not found`);
    return att;
  }

  private attemptsOf(invoiceId: InvoiceId): AttemptRec[] {
    return [...this.attempts.values()].filter((a) => a.invoiceId === invoiceId).sort((a, b) => a.seq - b.seq);
  }

  private latestAttempt(invoiceId: InvoiceId): AttemptRec | null {
    const list = this.attemptsOf(invoiceId);
    return list[list.length - 1] ?? null;
  }

  private openAttempt(invoiceId: InvoiceId): AttemptRec | null {
    return this.attemptsOf(invoiceId).find((a) => a.resolvedAt === null) ?? null;
  }

  // -------------------------------------------------------------------------
  // merchant: create invoice
  // -------------------------------------------------------------------------

  createInvoice(req: CreateInvoiceRequestParsed, scenario: MockScenario): CreateInvoiceResponse {
    this.tick();
    if (req.externalRef) {
      for (const inv of this.invoices.values()) {
        if (inv.merchantId === MOCK_MERCHANT_ID && inv.externalRef === req.externalRef) {
          throw new HttpError(409, 'EXTERNAL_REF_EXISTS', `externalRef ${req.externalRef} already used`, { invoiceId: inv.id });
        }
      }
    }
    const now = this.now();
    const idx = this.nextReceivingIndex++;
    const inv: InvoiceRec = {
      id: this.newInvoiceIdNow(),
      merchantId: MOCK_MERCHANT_ID,
      externalRef: req.externalRef ?? null,
      description: req.description ?? null,
      state: 'AWAITING_PAYMENT',
      stateVersion: 0,
      amount: req.amount,
      buyerAddress: lc(req.buyerAddress),
      receivingAddress: this.seed ? this.seedAddress() : derivedAddress(`ubay-mock:receiving:${this.addressSalt}:${idx}`),
      receivingIndex: idx,
      checkoutToken: `ct_${this.rand(24).toString('base64url')}`,
      reviewReason: null,
      paidTransferId: null,
      createdAt: now,
      expiresAt: now + req.ttlSeconds,
      graceSeconds: INVOICE_GRACE_S,
      updatedAt: now,
      scenario,
      paidAtBlock: null,
      secondPaymentInjected: false,
    };
    this.invoices.set(inv.id, inv);
    this.tokens.set(inv.checkoutToken, inv.id);
    this.addAudit(`merchant:${MOCK_MERCHANT_ID}`, 'invoice', inv.id, 'invoice.created', null, 'AWAITING_PAYMENT', {
      amount: inv.amount,
      scenario,
    });
    this.changed();
    return {
      ...this.invoiceView(inv),
      checkoutToken: inv.checkoutToken,
      checkoutUrl: `${this.opts.walletBaseUrl.replace(/\/+$/, '')}/pay/${inv.id}#${inv.checkoutToken}`,
    };
  }

  // -------------------------------------------------------------------------
  // buyer: attempts
  // -------------------------------------------------------------------------

  startAttempt(invoiceId: string, req: StartAttemptRequest, scenario: MockScenario | undefined): { attempt: Attempt; resumed: boolean } {
    this.tick();
    const inv = this.getInvoiceRec(invoiceId);
    if (req.chainId !== this.chain.id) {
      throw new HttpError(422, 'WRONG_CHAIN', `This invoice is on chain ${this.chain.id}, not ${req.chainId}`, { expectedChainId: this.chain.id });
    }
    if (lc(req.sender) !== inv.buyerAddress) {
      throw new HttpError(422, 'SENDER_MISMATCH', 'This invoice was issued to a different account', { expectedSender: inv.buyerAddress });
    }
    const open = this.openAttempt(inv.id);
    if (open) return { attempt: this.attemptView(open), resumed: true };
    if (inv.state !== 'AWAITING_PAYMENT') {
      throw new HttpError(409, 'INVOICE_NOT_PAYABLE', `Invoice is ${inv.state}`, { state: inv.state });
    }
    const now = this.now();
    if (now >= inv.expiresAt - ATTEMPT_MIN_REMAINING_S) {
      throw new HttpError(410, 'INVOICE_EXPIRED', `Invoice expires at ${inv.expiresAt}; fewer than ${ATTEMPT_MIN_REMAINING_S}s remain`, {
        expiresAt: inv.expiresAt,
      });
    }
    const att: AttemptRec = {
      id: this.newAttemptIdNow(),
      invoiceId: inv.id,
      seq: this.attemptsOf(inv.id).length + 1,
      state: 'CREATED',
      stateVersion: 0,
      sender: inv.buyerAddress,
      userOp: null,
      userOpHash: null,
      opNonce: null,
      approval: null,
      sponsorCalls: 0,
      sponsorDenyCode: null,
      submitStartedAt: null,
      submittedAtBlock: null,
      submitError: null,
      bundleTxHash: null,
      includedBlockNumber: null,
      includedBlockHash: null,
      resolvedAt: null,
      resolutionReason: null,
      createdAt: now,
      updatedAt: now,
      scenario: scenario ?? inv.scenario,
      includeNotBefore: null,
    };
    this.attempts.set(att.id, att);
    this.addAudit('api', 'attempt', att.id, 'attempt.created', null, 'CREATED', { invoiceId: inv.id, seq: att.seq });
    this.changed();
    return { attempt: this.attemptView(att), resumed: false };
  }

  getAttempt(id: string): Attempt {
    this.tick();
    return this.attemptView(this.getAttemptRec(id));
  }

  /** The inner ERC-20 call data: DEMOUSD.transfer(receivingAddress, amount). */
  private transferData(inv: InvoiceRec): ViemHex {
    return encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [inv.receivingAddress, BigInt(inv.amount)] });
  }

  /** The outer SimpleAccount call data: execute(DEMOUSD, 0, transfer(...)). */
  expectedCallData(inv: InvoiceRec): ViemHex {
    return encodeFunctionData({ abi: simpleAccountAbi, functionName: 'execute', args: [this.token.address, 0n, this.transferData(inv)] });
  }

  // -------------------------------------------------------------------------
  // sponsorship (POST /sponsor)
  // -------------------------------------------------------------------------

  async sponsor(req: SponsorRequestParsed, scenario: MockScenario | undefined): Promise<SponsorResponse> {
    this.tick();
    const inv = this.getInvoiceRec(req.invoiceId);
    const att = this.getAttemptRec(req.attemptId);
    if (att.invoiceId !== inv.id) throw new HttpError(404, 'ATTEMPT_NOT_FOUND', 'Attempt does not belong to this invoice');
    if (req.chainId !== this.chain.id) throw new HttpError(422, 'WRONG_CHAIN', `Expected chain ${this.chain.id}`);
    if (lc(req.entryPoint) !== lc(this.chain.entryPoint)) {
      throw new HttpError(400, 'VALIDATION_FAILED', `Unsupported EntryPoint ${req.entryPoint}`, { expected: this.chain.entryPoint });
    }
    const effective = scenario ?? att.scenario;
    const isFinal = req.mode === 'final';
    att.sponsorCalls += 1;

    const deny = (code: SponsorDenyCode, message: string): never => {
      const info = SPONSOR_DENY_INFO[code];
      if (code === 'SPONSOR_UNAVAILABLE') {
        att.sponsorDenyCode = code;
        att.stateVersion += 1;
      } else if (isFinal && info.attemptStateAfter === 'REJECTED_SPONSORSHIP' && att.state === 'CREATED') {
        att.sponsorDenyCode = code;
        this.setAttemptState(att, 'REJECTED_SPONSORSHIP', 'api', { denyCode: code });
        this.resolveAttempt(att, code);
      }
      this.addAudit('api', 'sponsorship', att.id, isFinal ? 'sponsorship.denied' : 'sponsorship.stub_denied', null, null, { code });
      this.changed();
      throw sponsorDeny(code, message);
    };

    if (effective === 'sponsor_unavailable' && att.sponsorCalls === 1) {
      deny('SPONSOR_UNAVAILABLE', 'Sponsorship is temporarily unavailable (mock scenario sponsor_unavailable; retry succeeds)');
    }

    const op = req.userOperation;
    // 1. sender
    if (lc(op.sender) !== inv.buyerAddress) deny('SPONSOR_DENIED_SENDER', "This wallet isn't the expected payer.");
    // 2. callData shape
    let dest: Address;
    let value: bigint;
    let func: ViemHex;
    try {
      const outer = decodeFunctionData({ abi: simpleAccountAbi, data: op.callData });
      if (outer.functionName !== 'execute') throw new Error('not execute');
      [dest, value, func] = outer.args as readonly [Address, bigint, ViemHex];
    } catch {
      return deny('SPONSOR_DENIED_CALLDATA', 'Only execute(DEMOUSD, 0, transfer(...)) can be sponsored.');
    }
    // 3. value
    if (value !== 0n) deny('SPONSOR_DENIED_VALUE', 'Native value must be 0.');
    // 4. inner call
    if (lc(dest) !== this.token.address) deny('SPONSOR_DENIED_TOKEN', 'Only DEMOUSD transfers can be sponsored.');
    let to: Address;
    let amount: bigint;
    try {
      const inner = decodeFunctionData({ abi: erc20Abi, data: func });
      if (inner.functionName !== 'transfer') throw new Error('not transfer');
      [to, amount] = inner.args as readonly [Address, bigint];
      const reencoded = encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to, amount] });
      if (lc(reencoded) !== lc(func)) throw new Error('trailing bytes');
    } catch {
      return deny('SPONSOR_DENIED_CALLDATA', 'Only the quoted transfer can be sponsored.');
    }
    // 5. recipient, 6. amount
    if (lc(to) !== inv.receivingAddress) deny('SPONSOR_DENIED_RECIPIENT', 'Recipient does not match the invoice.');
    if (amount !== BigInt(inv.amount)) deny('SPONSOR_DENIED_AMOUNT', 'Amount does not match the invoice.');
    // 7. invoice live
    const now = this.now();
    if (inv.state !== 'AWAITING_PAYMENT' || now >= inv.expiresAt) deny('SPONSOR_INVOICE_INACTIVE', 'This invoice can no longer be sponsored.');
    // 8. one in-flight
    if (att.state !== 'CREATED' || att.resolvedAt !== null || this.openAttempt(inv.id)?.id !== att.id) {
      deny('SPONSOR_ATTEMPT_IN_FLIGHT', 'A payment is already in progress.');
    }
    // mock-only policy denial
    if (effective === 'sponsor_denied' && isFinal) {
      deny('SPONSOR_DENIED_CALLDATA', 'Only the quoted payment can be sponsored (mock scenario sponsor_denied).');
    }

    const validAfter = now - 30;
    const validUntil = Math.min(now + SPONSOR_VALIDITY_S, inv.expiresAt + inv.graceSeconds);
    let fields: PaymasterFieldsHex;
    const provider = this.opts.paymasterProvider;
    if (provider) {
      if (!isFinal) fields = provider.stub();
      else {
        const { callGasLimit, verificationGasLimit, preVerificationGas, maxFeePerGas, maxPriorityFeePerGas } = op;
        if (!callGasLimit || !verificationGasLimit || !preVerificationGas || !maxFeePerGas || !maxPriorityFeePerGas) {
          throw new HttpError(400, 'VALIDATION_FAILED', 'Final sponsorship needs every gas field (estimate with the stub first)');
        }
        try {
          fields = await provider.sign(
            { sender: op.sender, nonce: op.nonce, factory: op.factory, factoryData: op.factoryData, callData: op.callData, callGasLimit, verificationGasLimit, preVerificationGas, maxFeePerGas, maxPriorityFeePerGas },
            { validUntil, validAfter },
          );
        } catch (e) {
          return deny('SPONSOR_UNAVAILABLE', `Paymaster signer failed: ${(e as Error).message}`);
        }
      }
    } else {
      const sig: ViemHex = isFinal
        ? (`${keccak256(toHex(`ubay-mock-sig:${att.id}:${att.sponsorCalls}`))}${keccak256(toHex(att.id)).slice(2)}1b` as ViemHex)
        : (`0x${'ff'.repeat(65)}` as ViemHex);
      fields = {
        paymaster: this.paymaster,
        paymasterData: encodePacked(['uint48', 'uint48', 'bytes'], [validUntil, validAfter, sig]),
        paymasterVerificationGasLimit: PM_VERIFICATION_GAS,
        paymasterPostOpGasLimit: PM_POSTOP_GAS,
      };
    }
    const paymasterData = fields.paymasterData;

    if (att.sponsorDenyCode === 'SPONSOR_UNAVAILABLE') {
      att.sponsorDenyCode = null;
      att.stateVersion += 1;
    }
    let sponsorshipId: number | null = null;
    if (isFinal) {
      sponsorshipId = this.nextLedgerId++;
      att.approval = { ledgerId: sponsorshipId, paymaster: fields.paymaster, paymasterData, validAfter, validUntil };
      att.stateVersion += 1;
      this.addAudit('api', 'sponsorship', att.id, 'sponsorship.approved', null, null, { sponsorshipId, validUntil });
    }
    this.changed();
    return {
      paymaster: fields.paymaster,
      paymasterData,
      paymasterVerificationGasLimit: fields.paymasterVerificationGasLimit,
      paymasterPostOpGasLimit: fields.paymasterPostOpGasLimit,
      validAfter,
      validUntil,
      isFinal,
      sponsor: { name: 'Ubay' },
      sponsorshipId,
    };
  }

  // -------------------------------------------------------------------------
  // PATCH /attempts/:id
  // -------------------------------------------------------------------------

  patchAttempt(id: string, body: PatchAttemptRequest): Attempt {
    this.tick();
    const att = this.getAttemptRec(id);
    const inv = this.getInvoiceRec(att.invoiceId);
    switch (body.event) {
      case 'signed': {
        if (att.state !== 'CREATED') {
          if (att.userOpHash && lc(att.userOpHash) === lc(body.userOpHash)) return this.attemptView(att); // no-op
          throw new HttpError(409, 'ATTEMPT_STATE_CONFLICT', `Attempt is ${att.state}; it cannot be signed again`, { state: att.state });
        }
        const op = body.userOp;
        if (lc(op.sender) !== att.sender) throw new HttpError(422, 'SENDER_MISMATCH', 'userOp.sender is not the invoice buyer');
        if (lc(op.callData) !== lc(this.expectedCallData(inv))) {
          throw new HttpError(422, 'CALLDATA_NOT_INVOICE', 'callData is not execute(DEMOUSD, 0, transfer(receivingAddress, amount))');
        }
        const ap = att.approval;
        if (!ap || lc(op.paymaster) !== lc(ap.paymaster) || lc(op.paymasterData) !== lc(ap.paymasterData)) {
          throw new HttpError(422, 'SPONSORSHIP_NOT_APPROVED', 'paymaster/paymasterData do not match an approved sponsorship for this attempt');
        }
        // Seeded ops carry an obviously fake 0x5eed… hash, so the v0.8 hash check is skipped while seeding.
        if (this.opts.verifyUserOpHash && !this.seed) {
          const computed = computeUserOpHash(op, this.chain);
          if (lc(computed) !== lc(body.userOpHash)) {
            throw new HttpError(422, 'USEROP_HASH_MISMATCH', 'userOpHash does not match the server-computed hash', { computed });
          }
        }
        att.userOp = op;
        att.userOpHash = lc(body.userOpHash);
        att.opNonce = toBaseUnits(BigInt(op.nonce));
        this.setAttemptState(att, 'SIGNED', 'api', { userOpHash: att.userOpHash });
        this.changed();
        return this.attemptView(att);
      }
      case 'client_submitted': {
        if (!att.userOpHash) throw new HttpError(409, 'ATTEMPT_NOT_SIGNED', 'Attempt has no signed op');
        if (lc(body.bundlerReturnedHash) !== att.userOpHash) {
          throw new HttpError(409, 'ATTEMPT_STATE_CONFLICT', 'bundlerReturnedHash differs from the stored userOpHash');
        }
        if (att.state === 'SIGNED') this.markSubmitted(att, inv);
        return this.attemptView(att);
      }
      case 'client_submit_failed': {
        if (att.state !== 'SIGNED' && att.state !== 'SUBMITTED') {
          throw new HttpError(409, 'ATTEMPT_STATE_CONFLICT', `Attempt is ${att.state}`);
        }
        const { code, message } = body.rpcError;
        const paymasterRejected = code === -32501 || /\bAA3\d\b/.test(message);
        att.submitError = `${code}: ${message}`;
        this.setAttemptState(att, paymasterRejected ? 'REJECTED_SPONSORSHIP' : 'DROPPED', 'api', { rpcError: body.rpcError });
        this.resolveAttempt(att, paymasterRejected ? 'BUNDLER_PAYMASTER_REJECTED' : 'BUNDLER_REJECTED');
        this.afterAttemptFailed(inv);
        this.changed();
        return this.attemptView(att);
      }
    }
  }

  // -------------------------------------------------------------------------
  // POST /attempts/:id/submit (server relays to the "bundler")
  // -------------------------------------------------------------------------

  async submit(id: string): Promise<SubmitAttemptResponse> {
    this.tick();
    const att = this.getAttemptRec(id);
    const inv = this.getInvoiceRec(att.invoiceId);
    if (att.state === 'CREATED') throw new HttpError(409, 'ATTEMPT_NOT_SIGNED', 'PATCH {event:"signed"} must come before submit');
    if (att.state === 'SUBMITTED' || att.state === 'UNKNOWN') {
      // Re-send of the same op: safe, the bundler dedupes by hash.
      return this.relay(att, inv);
    }
    if (att.state !== 'SIGNED') throw new HttpError(409, 'ATTEMPT_STATE_CONFLICT', `Attempt is ${att.state}`, { state: att.state });
    if (this.now() >= inv.expiresAt) {
      throw new HttpError(410, 'INVOICE_EXPIRED', 'Submission refused at or after expiresAt', { expiresAt: inv.expiresAt });
    }
    this.markSubmitted(att, inv); // write-ahead: SUBMITTED is committed before the bundler call
    return this.relay(att, inv);
  }

  private async relay(att: AttemptRec, inv: InvoiceRec): Promise<SubmitAttemptResponse> {
    const relay = this.opts.bundlerRelay;
    if (!relay || !att.userOp) return { id: att.id, state: att.state, userOpHash: att.userOpHash!, bundlerAck: true };
    const r = await relay.send(att.userOp, this.chain.entryPoint);
    if (r.kind === 'accepted') {
      this.addAudit('api', 'attempt', att.id, 'bundler.accepted', att.state, att.state, { userOpHash: r.userOpHash });
      return { id: att.id, state: att.state, userOpHash: att.userOpHash!, bundlerAck: true };
    }
    if (r.kind === 'timeout') {
      att.submitError = r.message;
      this.addAudit('api', 'attempt', att.id, 'bundler.timeout', att.state, att.state, { message: r.message });
      return { id: att.id, state: att.state, userOpHash: att.userOpHash!, bundlerAck: false };
    }
    // Definite rejection: already-known / already-included is not a rejection.
    if (/already known|already in mempool|AA25/i.test(r.message)) {
      return { id: att.id, state: att.state, userOpHash: att.userOpHash!, bundlerAck: true };
    }
    if (att.state !== 'SUBMITTED') return { id: att.id, state: att.state, userOpHash: att.userOpHash!, bundlerAck: false };
    const paymasterRejected = r.code === -32501 || /\bAA3\d\b/.test(r.message);
    att.submitError = `${r.code}: ${r.message}`;
    this.setAttemptState(att, paymasterRejected ? 'REJECTED_SPONSORSHIP' : 'DROPPED', 'api', { rpcError: { code: r.code, message: r.message } }); // A5 / A6
    this.resolveAttempt(att, paymasterRejected ? 'BUNDLER_PAYMASTER_REJECTED' : 'BUNDLER_REJECTED');
    this.afterAttemptFailed(inv);
    this.changed();
    if (paymasterRejected) {
      throw new HttpError(502, 'SPONSORSHIP_REJECTED', 'Sponsorship unavailable — you were not charged', { rpcError: { code: r.code, message: r.message } });
    }
    return { id: att.id, state: att.state, userOpHash: att.userOpHash!, bundlerAck: true };
  }

  private markSubmitted(att: AttemptRec, inv: InvoiceRec): void {
    att.submitStartedAt = this.now();
    att.submittedAtBlock = this.head.number;
    this.setAttemptState(att, 'SUBMITTED', 'api');
    if (inv.state === 'AWAITING_PAYMENT') this.setInvoiceState(inv, 'CONFIRMING', 'api'); // I1
    this.changed();
  }

  /** I3 / I5: a resolved failed attempt sends a CONFIRMING invoice back to AWAITING_PAYMENT (or EXPIRED). */
  private afterAttemptFailed(inv: InvoiceRec): void {
    if (inv.state !== 'CONFIRMING') return;
    if (this.openAttempt(inv.id)) return;
    const to: InvoiceState = this.now() < inv.expiresAt ? 'AWAITING_PAYMENT' : 'EXPIRED';
    this.setInvoiceState(inv, to, 'worker:mock#1');
  }

  // -------------------------------------------------------------------------
  // fake chain
  // -------------------------------------------------------------------------

  /** Mine `n` blocks; each block includes pending ops, advances confirmations and finalizes at depth N. */
  // -------------------------------------------------------------------------
  // chain mode hooks (driven by ChainPoller against anvil + Alto)
  // -------------------------------------------------------------------------

  /** Record the node's latest block (chain mode). */
  setChainHead(b: Block): void {
    if (b.hash === this.head.hash) return;
    this.blocks.push(b);
    if (this.blocks.length > 512) this.blocks.splice(0, this.blocks.length - 512);
    this.tickExpiry();
    this.changed();
  }

  /** Unresolved attempts with a userOpHash that the poller must look up. */
  chainTrackedAttempts(): AttemptRec[] {
    return [...this.attempts.values()].filter(
      (a) =>
        a.resolvedAt === null &&
        a.userOpHash !== null &&
        (a.state === 'SUBMITTED' || a.state === 'UNKNOWN' || a.state === 'INCLUDED_SUCCESS' || a.state === 'INCLUDED_REVERTED'),
    );
  }

  /** A7 / A8: receipt found and verified on the node. */
  markIncluded(att: AttemptRec, r: { success: boolean; txHash: Hash; blockNumber: number; blockHash: Hash }): void {
    if (att.includedBlockHash === r.blockHash && att.bundleTxHash === r.txHash) return;
    att.bundleTxHash = r.txHash;
    att.includedBlockNumber = r.blockNumber;
    att.includedBlockHash = r.blockHash;
    this.setAttemptState(att, r.success ? 'INCLUDED_SUCCESS' : 'INCLUDED_REVERTED', 'worker:mock-chain', {
      txHash: r.txHash,
      blockNumber: r.blockNumber,
    });
    this.changed();
  }

  /** A9: inclusion block no longer canonical (or the node lost the receipt) before the threshold. */
  markReorged(att: AttemptRec, reason: string): void {
    if (att.includedBlockNumber === null) return;
    this.addAudit('worker:mock-chain', 'attempt', att.id, 'reorg.detected', att.state, 'SUBMITTED', {
      reason,
      blockNumber: att.includedBlockNumber,
      blockHash: att.includedBlockHash,
    });
    att.bundleTxHash = null;
    att.includedBlockNumber = null;
    att.includedBlockHash = null;
    this.setAttemptState(att, 'SUBMITTED', 'worker:mock-chain', { reason });
    this.changed();
  }

  /** A10 + §4 step 9: confirmed at depth N on a canonical block; classify the op's Transfer logs. */
  finalizeFromChain(
    att: AttemptRec,
    r: { txHash: Hash; blockNumber: number; blockHash: Hash; blockTimestamp: number; transfers: ChainTransferLog[] },
  ): void {
    if (att.resolvedAt !== null) return;
    const inv = this.getInvoiceRec(att.invoiceId);
    const actor = 'worker:mock-chain';
    if (att.state === 'INCLUDED_REVERTED') {
      this.resolveAttempt(att, 'REVERTED');
      this.addAudit(actor, 'attempt', att.id, 'attempt.resolved', att.state, att.state, { reason: 'REVERTED' });
      this.afterAttemptFailed(inv);
      this.changed();
      return;
    }
    this.resolveAttempt(att, 'CONFIRMED');
    this.addAudit(actor, 'attempt', att.id, 'attempt.resolved', att.state, att.state, { reason: 'CONFIRMED' });
    const block: Block = { number: r.blockNumber, hash: r.blockHash, timestamp: r.blockTimestamp };
    for (const t of r.transfers) {
      if (this.transfers.some((x) => x.txHash === r.txHash && x.logIndex === t.logIndex)) continue; // dedupe (chain, tx, logIndex)
      this.recordTransfer(inv, { ...t, block, txHash: r.txHash, source: 'ATTEMPT_RECEIPT', attempt: att });
    }
    this.afterAttemptFailed(inv); // no matching transfer moved the invoice → I3
    this.changed();
  }

  mine(n = 1): number {
    for (let i = 0; i < n; i++) this.mineOne();
    this.changed();
    return this.head.number;
  }

  private mineOne(): void {
    const block: Block = { number: this.head.number + 1, hash: this.randomHash(), timestamp: Math.max(this.now(), this.head.timestamp) };
    this.blocks.push(block);
    if (this.blocks.length > 512) this.blocks.splice(0, this.blocks.length - 512);
    const actor = 'worker:mock#1';

    // inclusion
    for (const att of this.attempts.values()) {
      if (att.state !== 'SUBMITTED' || att.resolvedAt !== null) continue;
      if (att.scenario === 'slow') continue;
      if (att.submittedAtBlock === null || att.submittedAtBlock >= block.number) continue;
      if (att.includeNotBefore !== null && block.timestamp < att.includeNotBefore) continue;
      const reverted = att.scenario === 'revert' && att.seq === 1;
      att.bundleTxHash = this.randomHash();
      att.includedBlockNumber = block.number;
      att.includedBlockHash = block.hash;
      this.setAttemptState(att, reverted ? 'INCLUDED_REVERTED' : 'INCLUDED_SUCCESS', actor, {
        txHash: att.bundleTxHash,
        blockNumber: block.number,
      });
    }

    // confirmation depth → finalize
    for (const att of this.attempts.values()) {
      if (att.resolvedAt !== null || att.includedBlockNumber === null) continue;
      if (att.state !== 'INCLUDED_SUCCESS' && att.state !== 'INCLUDED_REVERTED') continue;
      const depth = block.number - att.includedBlockNumber + 1;
      if (depth < this.chain.confirmations) continue; // confirmations are part of the status ETag
      this.finalizeAttempt(att, block);
    }

    // second payment after PAID
    for (const inv of this.invoices.values()) {
      if (inv.scenario !== 'second_payment' || inv.state !== 'PAID' || inv.secondPaymentInjected) continue;
      if (inv.paidAtBlock === null || block.number < inv.paidAtBlock + 1) continue;
      inv.secondPaymentInjected = true;
      this.recordTransfer(inv, {
        token: this.token.address,
        from: inv.buyerAddress,
        to: inv.receivingAddress,
        amount: inv.amount,
        block,
        txHash: this.randomHash(),
        source: 'ADDRESS_SCAN',
        attempt: null,
      });
    }

    this.tickExpiry();
  }

  private finalizeAttempt(att: AttemptRec, block: Block): void {
    const inv = this.getInvoiceRec(att.invoiceId);
    const actor = 'worker:mock#1';
    const includedBlock = this.blocks.find((b) => b.number === att.includedBlockNumber) ?? block;
    if (att.state === 'INCLUDED_REVERTED') {
      this.resolveAttempt(att, 'REVERTED');
      this.addAudit(actor, 'attempt', att.id, 'attempt.resolved', att.state, att.state, { reason: 'REVERTED' });
      this.afterAttemptFailed(inv);
      return;
    }
    let amount = BigInt(inv.amount);
    if (att.scenario === 'underpaid') amount -= SCENARIO_DELTA;
    if (att.scenario === 'overpaid') amount += SCENARIO_DELTA;
    const blockTs = att.scenario === 'late' ? Math.max(includedBlock.timestamp, inv.expiresAt + inv.graceSeconds + 1) : includedBlock.timestamp;
    this.resolveAttempt(att, 'CONFIRMED');
    this.addAudit(actor, 'attempt', att.id, 'attempt.resolved', att.state, att.state, { reason: 'CONFIRMED' });
    this.recordTransfer(inv, {
      token: this.token.address,
      from: att.sender,
      to: inv.receivingAddress,
      amount: toBaseUnits(amount > 0n ? amount : 1n),
      block: { ...includedBlock, timestamp: blockTs },
      txHash: att.bundleTxHash ?? this.randomHash(),
      source: 'ATTEMPT_RECEIPT',
      attempt: att,
    });
    // No matching transfer moved the invoice (e.g. unmatched): follow I3.
    this.afterAttemptFailed(inv);
  }

  private classify(inv: InvoiceRec, t: { token: Address; from: Address; to: Address; amount: BaseUnits; blockTs: number }): TransferClassification {
    if (lc(t.token) !== this.token.address) return 'UNMATCHED_WRONG_TOKEN';
    if (lc(t.from) !== inv.buyerAddress) return 'UNMATCHED_WRONG_SENDER';
    if (lc(t.to) !== inv.receivingAddress) return 'UNMATCHED_WRONG_DESTINATION';
    if (inv.state === 'PAID') return 'DUPLICATE_AFTER_PAID';
    // EXPIRED only ever moves to NEEDS_REVIEW (I8): any matching transfer after expiry is treated as LATE.
    if (inv.state === 'EXPIRED') return 'LATE';
    if (inv.state === 'NEEDS_REVIEW') return 'EXTRA_ON_REVIEW';
    if (t.blockTs > inv.expiresAt + inv.graceSeconds) return 'LATE';
    const a = BigInt(t.amount);
    const e = BigInt(inv.amount);
    if (a < e) return 'UNDERPAID';
    if (a > e) return 'OVERPAID';
    return 'EXACT';
  }

  private recordTransfer(
    inv: InvoiceRec,
    t: {
      token: Address;
      from: Address;
      to: Address;
      amount: BaseUnits;
      block: Block;
      txHash: Hash;
      source: TransferSource;
      attempt: AttemptRec | null;
      logIndex?: number;
    },
  ): void {
    const actor = 'worker:mock#1';
    const classification = this.classify(inv, { ...t, blockTs: t.block.timestamp });
    const unmatched = isUnmatched(classification);
    const vt: Omit<VerifiedTransfer, 'explorerUrl'> = {
      id: this.transfers.length + 1,
      chainId: this.chain.id,
      txHash: t.txHash,
      logIndex: t.logIndex ?? 0,
      blockNumber: t.block.number,
      blockHash: t.block.hash,
      blockTimestamp: t.block.timestamp,
      tokenAddress: lc(t.token),
      from: lc(t.from),
      to: lc(t.to),
      amount: t.amount,
      userOpHash: t.attempt?.userOpHash ?? null,
      attemptId: t.attempt?.id ?? null,
      invoiceId: unmatched ? null : inv.id,
      candidateInvoiceId: unmatched ? inv.id : null,
      classification,
      source: t.source,
      confirmations: this.chain.confirmations,
      recordedAt: this.now(),
    };
    this.transfers.push(vt);
    this.addAudit(actor, 'transfer', String(vt.id), 'transfer.recorded', null, null, {
      classification,
      amount: vt.amount,
      invoiceId: inv.id,
    });

    switch (classification) {
      case 'EXACT': {
        this.setInvoiceState(inv, 'PAID', actor, { paidTransferId: vt.id, paidAtBlock: this.head.number });
        const f: Fulfillment = {
          id: this.fulfillments.length + 1,
          invoiceId: inv.id,
          verifiedTransferId: vt.id,
          kind: 'DEMO_UNLOCK',
          payload: { unlockCode: this.unlockCode() },
          createdAt: this.now(),
        };
        this.fulfillments.push(f);
        this.addAudit(actor, 'fulfillment', String(f.id), 'fulfillment.created', null, null, { invoiceId: inv.id });
        break;
      }
      case 'UNDERPAID':
      case 'OVERPAID':
      case 'LATE':
        this.setInvoiceState(inv, 'NEEDS_REVIEW', actor, { reviewReason: classification });
        break;
      case 'DUPLICATE_AFTER_PAID':
        this.addAudit(actor, 'invoice', inv.id, 'exception.second_payment', inv.state, inv.state, { transferId: vt.id });
        break;
      case 'EXTRA_ON_REVIEW':
        this.addAudit(actor, 'invoice', inv.id, 'exception.extra_on_review', inv.state, inv.state, { transferId: vt.id });
        break;
      default:
        this.addAudit(actor, 'invoice', inv.id, 'exception.unmatched_transfer', inv.state, inv.state, {
          transferId: vt.id,
          classification,
        });
    }
  }

  /** Mock-only: a confirmed direct transfer to the invoice's receiving address (scanner path). */
  injectTransfer(input: InjectTransferInput): VerifiedTransfer {
    this.tick();
    const inv = this.getInvoiceRec(input.invoiceId);
    if (this.opts.mode === 'chain') throw new HttpError(400, 'VALIDATION_FAILED', 'Use a real transfer on the sim chain in chain mode');
    this.mineOne();
    const block = this.head;
    const ts = input.late ? Math.max(block.timestamp, inv.expiresAt + inv.graceSeconds + 1) : block.timestamp;
    this.recordTransfer(inv, {
      token: input.token ?? this.token.address,
      from: input.from ?? inv.buyerAddress,
      to: input.to ?? inv.receivingAddress,
      amount: input.amount ?? inv.amount,
      block: { ...block, timestamp: ts },
      txHash: this.randomHash(),
      source: 'ADDRESS_SCAN',
      attempt: null,
    });
    this.changed();
    const vt = this.transfers[this.transfers.length - 1]!;
    return { ...vt, explorerUrl: explorerUrl(vt.chainId, { tx: vt.txHash }) };
  }

  // -------------------------------------------------------------------------
  // expiry (expirer loop)
  // -------------------------------------------------------------------------

  /** Lazy expiry, run before every read/write. */
  tick(): void {
    if (this.tickExpiry()) this.changed();
  }

  private tickExpiry(): boolean {
    const now = this.now();
    let changed = false;
    for (const inv of this.invoices.values()) {
      if (inv.state !== 'AWAITING_PAYMENT' || now < inv.expiresAt) continue;
      for (const att of this.attemptsOf(inv.id)) {
        if (att.resolvedAt !== null) continue;
        if (att.state === 'CREATED') {
          this.setAttemptState(att, 'DROPPED', 'worker:mock#1', { reason: 'ABANDONED' });
          this.resolveAttempt(att, 'ABANDONED'); // A13
          changed = true;
        } else if (att.state === 'SIGNED' && now > (att.approval?.validUntil ?? inv.expiresAt) + DROP_MARGIN_S) {
          this.setAttemptState(att, 'DROPPED', 'worker:mock#1', { reason: 'EXPIRED_VALIDITY' });
          this.resolveAttempt(att, 'EXPIRED_VALIDITY'); // A11
          changed = true;
        }
      }
      if (!this.openAttempt(inv.id)) {
        this.setInvoiceState(inv, 'EXPIRED', 'worker:mock#1'); // I5
        changed = true;
      }
    }
    return changed;
  }

  // -------------------------------------------------------------------------
  // views
  // -------------------------------------------------------------------------

  private attemptConfirmations(att: AttemptRec): { current: number; required: number } {
    const required = this.chain.confirmations;
    if (att.includedBlockNumber === null) return { current: 0, required };
    if (att.resolvedAt !== null) return { current: required, required };
    return { current: Math.min(this.head.number - att.includedBlockNumber + 1, required), required };
  }

  attemptView(att: AttemptRec): Attempt {
    const inv = this.getInvoiceRec(att.invoiceId);
    return {
      id: att.id,
      invoiceId: att.invoiceId,
      seq: att.seq,
      state: att.state,
      stateVersion: att.stateVersion,
      sender: att.sender,
      chainId: this.chain.id,
      entryPoint: this.chain.entryPoint,
      call: { to: this.token.address, data: this.transferData(inv), value: toBaseUnits(0n) },
      userOpHash: att.userOpHash,
      userOp: att.userOp,
      opNonce: att.opNonce,
      validUntil: att.approval?.validUntil ?? null,
      sponsorDenyCode: att.sponsorDenyCode,
      bundleTxHash: att.bundleTxHash,
      includedBlockNumber: att.includedBlockNumber,
      confirmations: this.attemptConfirmations(att),
      submitError: att.submitError,
      resolvedAt: att.resolvedAt,
      resolutionReason: att.resolutionReason,
      createdAt: att.createdAt,
      updatedAt: att.updatedAt,
    };
  }

  private attemptSummary(att: AttemptRec): AttemptSummary {
    return {
      id: att.id,
      seq: att.seq,
      state: att.state,
      userOpHash: att.userOpHash,
      txHash: att.bundleTxHash,
      sponsorDenyCode: att.sponsorDenyCode,
      resolved: att.resolvedAt !== null,
    };
  }

  private invoiceConfirmations(inv: InvoiceRec): { current: number; required: number } {
    const required = this.chain.confirmations;
    if (inv.state === 'PAID') return { current: required, required };
    const latest = this.latestAttempt(inv.id);
    return latest ? this.attemptConfirmations(latest) : { current: 0, required };
  }

  private fulfillmentOf(inv: InvoiceRec): Fulfillment | null {
    return this.fulfillments.find((f) => f.invoiceId === inv.id) ?? null;
  }

  invoiceView(inv: InvoiceRec): Invoice {
    const latest = this.latestAttempt(inv.id);
    const paid = inv.paidTransferId !== null ? this.transfers.find((t) => t.id === inv.paidTransferId) : undefined;
    return {
      id: inv.id,
      externalRef: inv.externalRef,
      description: inv.description,
      merchant: { id: inv.merchantId, name: this.opts.merchantName },
      state: inv.state,
      stateVersion: inv.stateVersion,
      reviewReason: inv.reviewReason,
      chainId: this.chain.id,
      token: this.token,
      amount: inv.amount,
      buyerAddress: inv.buyerAddress,
      receivingAddress: inv.receivingAddress,
      createdAt: inv.createdAt,
      expiresAt: inv.expiresAt,
      graceSeconds: inv.graceSeconds,
      serverNow: this.now(),
      attempt: latest ? this.attemptView(latest) : null,
      confirmations: this.invoiceConfirmations(inv),
      paidTxHash: paid?.txHash ?? null,
      fulfillment: this.fulfillmentOf(inv),
    };
  }

  getInvoice(id: string): Invoice {
    this.tick();
    return this.invoiceView(this.getInvoiceRec(id));
  }

  /** Weak ETag over everything the status payload shows (state_version alone would hide confirmation progress). */
  statusEtag(id: string): string {
    const inv = this.getInvoiceRec(id);
    const att = this.latestAttempt(inv.id);
    const conf = this.invoiceConfirmations(inv).current;
    return `W/"${inv.stateVersion}.${att?.seq ?? 0}.${att?.stateVersion ?? 0}.${conf}"`;
  }

  getStatus(id: string): InvoiceStatus {
    this.tick();
    const inv = this.getInvoiceRec(id);
    const latest = this.latestAttempt(inv.id);
    return {
      id: inv.id,
      state: inv.state,
      stateVersion: inv.stateVersion,
      reviewReason: inv.reviewReason,
      attempt: latest ? this.attemptSummary(latest) : null,
      confirmations: this.invoiceConfirmations(inv),
      fulfilled: this.fulfillmentOf(inv) !== null,
      expiresAt: inv.expiresAt,
      serverNow: this.now(),
    };
  }

  private summaryView(inv: InvoiceRec): MerchantInvoiceSummary {
    const related = this.transfers.filter((t) => t.invoiceId === inv.id);
    const touching = this.transfers.filter((t) => t.invoiceId === inv.id || t.candidateInvoiceId === inv.id);
    const verified = related.length ? related.reduce((s, t) => s + BigInt(t.amount), 0n) : null;
    const exceptions = [...new Set(touching.map((t) => t.classification).filter((c) => c !== 'EXACT'))];
    const paid = inv.paidTransferId !== null ? related.find((t) => t.id === inv.paidTransferId) : undefined;
    const linkTx = paid ?? related[related.length - 1];
    return {
      id: inv.id,
      externalRef: inv.externalRef,
      description: inv.description,
      state: inv.state,
      chainId: this.chain.id,
      expectedAmount: inv.amount,
      verifiedAmount: verified === null ? null : toBaseUnits(verified),
      difference: verified === null ? null : toSignedBaseUnits(verified - BigInt(inv.amount)),
      reviewReason: inv.reviewReason,
      attempts: this.attemptsOf(inv.id).length,
      exceptions,
      explorerUrl: linkTx ? explorerUrl(this.chain.id, { tx: linkTx.txHash }) : null,
      fulfilled: this.fulfillmentOf(inv) !== null,
      createdAt: inv.createdAt,
      expiresAt: inv.expiresAt,
    };
  }

  listInvoices(q: { state?: InvoiceState | undefined; limit: number; cursor?: string | undefined }): MerchantInvoiceListResponse {
    this.tick();
    let list = [...this.invoices.values()].sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)); // newest first (ULID)
    if (q.state) list = list.filter((i) => i.state === q.state);
    if (q.cursor) {
      const idx = list.findIndex((i) => i.id === q.cursor);
      if (idx < 0) throw new HttpError(400, 'VALIDATION_FAILED', 'Unknown cursor');
      list = list.slice(idx + 1);
    }
    const page = list.slice(0, q.limit);
    const nextCursor = list.length > q.limit ? page[page.length - 1]!.id : null;
    return { items: page.map((i) => this.summaryView(i)), nextCursor };
  }

  merchantDetail(id: string): MerchantInvoiceDetail {
    this.tick();
    const inv = this.getInvoiceRec(id);
    const attemptIds = new Set(this.attemptsOf(inv.id).map((a) => a.id as string));
    const transferIds = new Set(
      this.transfers.filter((t) => t.invoiceId === inv.id || t.candidateInvoiceId === inv.id).map((t) => String(t.id)),
    );
    const fulfillment = this.fulfillmentOf(inv);
    return {
      invoice: this.invoiceView(inv),
      summary: this.summaryView(inv),
      attempts: this.attemptsOf(inv.id).map((a) => this.attemptView(a)),
      transfers: this.transfers
        .filter((t) => t.invoiceId === inv.id || t.candidateInvoiceId === inv.id)
        .map((t) => ({ ...t, explorerUrl: explorerUrl(t.chainId, { tx: t.txHash }) })),
      fulfillment,
      audit: this.audit.filter(
        (e) =>
          (e.entityType === 'invoice' && e.entityId === inv.id) ||
          (e.entityType === 'attempt' && attemptIds.has(e.entityId)) ||
          (e.entityType === 'sponsorship' && attemptIds.has(e.entityId)) ||
          (e.entityType === 'transfer' && transferIds.has(e.entityId)) ||
          (e.entityType === 'fulfillment' && fulfillment !== null && e.entityId === String(fulfillment.id)),
      ),
    };
  }

  health(): HealthResponse {
    const unresolved = [...this.attempts.values()].filter((a) => a.resolvedAt === null);
    return {
      status: 'ok',
      db: { ok: true, walMode: false },
      chain: { chainId: this.chain.id, head: this.head.number, headAgeSec: Math.max(0, this.now() - this.head.timestamp) },
      bundler: { ok: true, entryPoint: this.chain.entryPoint },
      worker: {
        reconciler: { holder: 'mock', heartbeatAgeSec: 0 },
        scanner: { cursor: Math.max(0, this.head.number - this.chain.confirmations + 1), lagBlocks: this.chain.confirmations - 1 },
      },
      queues: {
        unresolvedAttempts: unresolved.length,
        unknownAttempts: unresolved.filter((a) => a.state === 'UNKNOWN').length,
        needsReview: [...this.invoices.values()].filter((i) => i.state === 'NEEDS_REVIEW').length,
      },
      mock: { scenario: this.defaultScenario },
    };
  }

  /** Debug dump for GET /__mock/state (not part of the contract). */
  snapshot(): Record<string, unknown> {
    return {
      now: this.now(),
      head: this.head,
      defaultScenario: this.defaultScenario,
      chain: { id: this.chain.id, confirmations: this.chain.confirmations, entryPoint: this.chain.entryPoint },
      token: this.token,
      paymaster: this.paymaster,
      invoices: [...this.invoices.values()].map((i) => ({
        ...this.invoiceView(i),
        scenario: i.scenario,
        checkoutToken: i.checkoutToken,
      })),
      transfers: this.transfers,
      fulfillments: this.fulfillments,
      counts: {
        invoices: this.invoices.size,
        attempts: this.attempts.size,
        transfers: this.transfers.length,
        fulfillments: this.fulfillments.length,
        audit: this.audit.length,
        unmatched: this.transfers.filter((t) => (UNMATCHED_CLASSIFICATIONS as readonly string[]).includes(t.classification)).length,
      },
    };
  }
}

/** EntryPoint v0.8 userOpHash, as the wallet computes it (viem). */
export function computeUserOpHash(op: SignedUserOperation, chain: ChainConfig): Hash {
  return getUserOperationHash({
    chainId: chain.id,
    entryPointAddress: chain.entryPoint,
    entryPointVersion: chain.entryPointVersion,
    userOperation: {
      sender: op.sender,
      nonce: BigInt(op.nonce),
      factory: op.factory ?? undefined,
      factoryData: op.factoryData ?? undefined,
      callData: op.callData,
      callGasLimit: BigInt(op.callGasLimit),
      verificationGasLimit: BigInt(op.verificationGasLimit),
      preVerificationGas: BigInt(op.preVerificationGas),
      maxFeePerGas: BigInt(op.maxFeePerGas),
      maxPriorityFeePerGas: BigInt(op.maxPriorityFeePerGas),
      paymaster: op.paymaster,
      paymasterVerificationGasLimit: BigInt(op.paymasterVerificationGasLimit),
      paymasterPostOpGasLimit: BigInt(op.paymasterPostOpGasLimit),
      paymasterData: op.paymasterData,
      signature: op.signature,
    },
  });
}

/** sha256 of canonical JSON (sorted keys), used for idempotency request hashes. */
export type { AttemptRec, InvoiceRec };

export function canonicalHash(value: unknown): string {
  const canon = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(canon);
    if (v && typeof v === 'object') {
      return Object.fromEntries(
        Object.keys(v as Record<string, unknown>)
          .sort()
          .map((k) => [k, canon((v as Record<string, unknown>)[k])]),
      );
    }
    return v;
  };
  return createHash('sha256').update(JSON.stringify(canon(value) ?? null)).digest('hex');
}
