/**
 * zod schemas + inferred types for every request/response of the Ubay API.
 * Source: docs/sections/02-backend-and-reconciliation.md §3, §7 and docs/sections/01-chain-and-sponsorship.md §4.
 *
 * Conventions:
 * - Amounts: base-unit integer strings (BaseUnits). Compare with BigInt.
 * - Timestamps: integer unix seconds (UTC).
 * - Addresses: 0x + 40 hex (any case on the wire; the server stores and returns them lowercased).
 * - UserOperation numeric fields: JSON-RPC hex quantities ("0x0"), as sent to the bundler.
 * - Response objects are parsed with zod's default "strip" mode so the server can add fields without breaking clients.
 */
import { z } from 'zod';
import { ApiErrorCode } from './errors.js';
import { ATTEMPT_ID_RE, INVOICE_ID_RE, type AttemptId, type InvoiceId } from './ids.js';
import { SponsorDenyCode } from './sponsor.js';
import {
  AttemptState,
  FulfillmentKind,
  InvoiceState,
  ReviewReason,
  TransferClassification,
  TransferSource,
} from './states.js';
import {
  BASE_UNITS_RE,
  POSITIVE_BASE_UNITS_RE,
  SIGNED_BASE_UNITS_RE,
  type BaseUnits,
  type SignedBaseUnits,
} from './units.js';
import { INVOICE_TTL_DEFAULT_S, INVOICE_TTL_MAX_S, INVOICE_TTL_MIN_S } from './chains.js';

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

export type Address = `0x${string}`;
export type Hex = `0x${string}`;
export type Hash = `0x${string}`;

export const AddressSchema = z
  .string()
  .regex(/^0x[0-9a-fA-F]{40}$/, 'expected a 20-byte 0x address') as unknown as z.ZodType<Address, string>;
export const HexSchema = z.string().regex(/^0x([0-9a-fA-F]{2})*$/, 'expected 0x-prefixed even-length hex') as unknown as z.ZodType<
  Hex,
  string
>;
export const HashSchema = z.string().regex(/^0x[0-9a-fA-F]{64}$/, 'expected a 32-byte 0x hash') as unknown as z.ZodType<
  Hash,
  string
>;
/** JSON-RPC quantity: "0x0", "0x1a" (no leading zeros required). */
export const HexQuantitySchema = z.string().regex(/^0x[0-9a-fA-F]+$/, 'expected a 0x hex quantity') as unknown as z.ZodType<
  Hex,
  string
>;

export const BaseUnitsSchema = z.string().regex(BASE_UNITS_RE, 'expected base units (non-negative integer string)') as unknown as z.ZodType<
  BaseUnits,
  string
>;
export const PositiveBaseUnitsSchema = z
  .string()
  .regex(POSITIVE_BASE_UNITS_RE, 'expected positive base units (integer string, no leading zeros)') as unknown as z.ZodType<
  BaseUnits,
  string
>;
export const SignedBaseUnitsSchema = z.string().regex(SIGNED_BASE_UNITS_RE, 'expected signed integer string') as unknown as z.ZodType<
  SignedBaseUnits,
  string
>;

export const UnixSecondsSchema = z.number().int().nonnegative();
export const ChainIdSchema = z.number().int().positive();

export const InvoiceIdSchema = z.string().regex(INVOICE_ID_RE, 'expected inv_<ULID>') as unknown as z.ZodType<InvoiceId, string>;
export const AttemptIdSchema = z.string().regex(ATTEMPT_ID_RE, 'expected att_<ULID>') as unknown as z.ZodType<AttemptId, string>;

export const InvoiceStateSchema = z.enum(InvoiceState);
export const AttemptStateSchema = z.enum(AttemptState);
export const TransferClassificationSchema = z.enum(TransferClassification);
export const ReviewReasonSchema = z.enum(ReviewReason);
export const TransferSourceSchema = z.enum(TransferSource);
export const SponsorDenyCodeSchema = z.enum(SponsorDenyCode);
export const ApiErrorCodeSchema = z.enum(ApiErrorCode);

// ---------------------------------------------------------------------------
// Error envelope
// ---------------------------------------------------------------------------

export const ApiErrorSchema = z.object({
  code: ApiErrorCodeSchema,
  message: z.string(),
  details: z.record(z.string(), z.unknown()).optional(),
});
export const ErrorEnvelopeSchema = z.object({ error: ApiErrorSchema });
export type ApiErrorBody = z.infer<typeof ApiErrorSchema>;
export type ErrorEnvelope = z.infer<typeof ErrorEnvelopeSchema>;

// ---------------------------------------------------------------------------
// Shared building blocks
// ---------------------------------------------------------------------------

export const TokenInfoSchema = z.object({
  address: AddressSchema,
  symbol: z.string(),
  decimals: z.number().int().min(0).max(36),
});
export type TokenInfo = z.infer<typeof TokenInfoSchema>;

export const MerchantInfoSchema = z.object({
  id: z.string(),
  name: z.string(),
});
export type MerchantInfo = z.infer<typeof MerchantInfoSchema>;

/** `confirmations.current` is 0 until inclusion and capped at `required`. `required` comes from the API, never hard-coded in a UI. */
export const ConfirmationsSchema = z.object({
  current: z.number().int().nonnegative(),
  required: z.number().int().positive(),
});
export type Confirmations = z.infer<typeof ConfirmationsSchema>;

/** The inner ERC-20 call the buyer's account must execute: `DEMOUSD.transfer(receivingAddress, amount)`. */
export const PaymentCallSchema = z.object({
  to: AddressSchema,
  data: HexSchema,
  value: BaseUnitsSchema,
});
export type PaymentCall = z.infer<typeof PaymentCallSchema>;

export const FulfillmentPayloadSchema = z.object({ unlockCode: z.string() }).catchall(z.unknown());
export const FulfillmentSchema = z.object({
  id: z.number().int().positive(),
  invoiceId: InvoiceIdSchema,
  verifiedTransferId: z.number().int().positive(),
  kind: z.enum(FulfillmentKind),
  payload: FulfillmentPayloadSchema,
  createdAt: UnixSecondsSchema,
});
export type Fulfillment = z.infer<typeof FulfillmentSchema>;

// ---------------------------------------------------------------------------
// UserOperation (EntryPoint v0.7/v0.8 unpacked RPC form)
// ---------------------------------------------------------------------------

const userOpCore = {
  sender: AddressSchema,
  nonce: HexQuantitySchema,
  factory: AddressSchema.nullish(),
  factoryData: HexSchema.nullish(),
  callData: HexSchema,
};

const userOpGas = {
  callGasLimit: HexQuantitySchema,
  verificationGasLimit: HexQuantitySchema,
  preVerificationGas: HexQuantitySchema,
  maxFeePerGas: HexQuantitySchema,
  maxPriorityFeePerGas: HexQuantitySchema,
};

/** Op sent to POST /sponsor. Gas and paymaster fields may be missing at the stub stage. */
export const UnsignedUserOperationSchema = z.object({
  ...userOpCore,
  callGasLimit: HexQuantitySchema.optional(),
  verificationGasLimit: HexQuantitySchema.optional(),
  preVerificationGas: HexQuantitySchema.optional(),
  maxFeePerGas: HexQuantitySchema.optional(),
  maxPriorityFeePerGas: HexQuantitySchema.optional(),
  paymaster: AddressSchema.nullish(),
  paymasterVerificationGasLimit: HexQuantitySchema.nullish(),
  paymasterPostOpGasLimit: HexQuantitySchema.nullish(),
  paymasterData: HexSchema.nullish(),
  signature: HexSchema.optional(),
});
export type UnsignedUserOperation = z.infer<typeof UnsignedUserOperationSchema>;

/**
 * Fully signed op stored on the attempt (PATCH {event:"signed"}). `paymaster` is REQUIRED:
 * there is no buyer-paid fallback (docs/sections/01 §4.3 hard rule).
 */
export const SignedUserOperationSchema = z.object({
  ...userOpCore,
  ...userOpGas,
  paymaster: AddressSchema,
  paymasterVerificationGasLimit: HexQuantitySchema,
  paymasterPostOpGasLimit: HexQuantitySchema,
  paymasterData: HexSchema,
  signature: HexSchema,
});
export type SignedUserOperation = z.infer<typeof SignedUserOperationSchema>;

// ---------------------------------------------------------------------------
// Attempts
// ---------------------------------------------------------------------------

export const AttemptSchema = z.object({
  id: AttemptIdSchema,
  invoiceId: InvoiceIdSchema,
  seq: z.number().int().positive(),
  state: AttemptStateSchema,
  stateVersion: z.number().int().nonnegative(),
  sender: AddressSchema,
  chainId: ChainIdSchema,
  entryPoint: AddressSchema,
  call: PaymentCallSchema,
  /** Set once signed (PATCH signed). */
  userOpHash: HashSchema.nullable(),
  /** Signed op as stored by the server (public data only); lets a reloaded wallet show what it signed. */
  userOp: SignedUserOperationSchema.nullable(),
  opNonce: BaseUnitsSchema.nullable(),
  /** Paymaster validUntil of the approved sponsorship (hard death time of the op). */
  validUntil: UnixSecondsSchema.nullable(),
  /** Deny code of the last sponsorship decision that rejected or failed this attempt (incl. SPONSOR_UNAVAILABLE). */
  sponsorDenyCode: SponsorDenyCodeSchema.nullable(),
  bundleTxHash: HashSchema.nullable(),
  includedBlockNumber: z.number().int().nonnegative().nullable(),
  confirmations: ConfirmationsSchema,
  submitError: z.string().nullable(),
  resolvedAt: UnixSecondsSchema.nullable(),
  resolutionReason: z.string().nullable(),
  createdAt: UnixSecondsSchema,
  updatedAt: UnixSecondsSchema,
});
export type Attempt = z.infer<typeof AttemptSchema>;

/** Compact attempt view embedded in status/invoice payloads (the LATEST attempt, resolved or not). */
export const AttemptSummarySchema = z.object({
  id: AttemptIdSchema,
  seq: z.number().int().positive(),
  state: AttemptStateSchema,
  userOpHash: HashSchema.nullable(),
  txHash: HashSchema.nullable(),
  sponsorDenyCode: SponsorDenyCodeSchema.nullable(),
  resolved: z.boolean(),
});
export type AttemptSummary = z.infer<typeof AttemptSummarySchema>;

// ---------------------------------------------------------------------------
// Invoices
// ---------------------------------------------------------------------------

/** POST /invoices (merchant). */
export const CreateInvoiceRequestSchema = z.object({
  externalRef: z.string().min(1).max(128).optional(),
  /** Fictional item label shown on checkout, e.g. "Golden Badge". */
  description: z.string().min(1).max(200).optional(),
  amount: PositiveBaseUnitsSchema,
  buyerAddress: AddressSchema,
  ttlSeconds: z.number().int().min(INVOICE_TTL_MIN_S).max(INVOICE_TTL_MAX_S).default(INVOICE_TTL_DEFAULT_S),
});
export type CreateInvoiceRequest = z.input<typeof CreateInvoiceRequestSchema>;
export type CreateInvoiceRequestParsed = z.output<typeof CreateInvoiceRequestSchema>;

/** Full invoice view (GET /invoices/:id, buyer or merchant). */
export const InvoiceSchema = z.object({
  id: InvoiceIdSchema,
  externalRef: z.string().nullable(),
  description: z.string().nullable(),
  merchant: MerchantInfoSchema,
  state: InvoiceStateSchema,
  stateVersion: z.number().int().nonnegative(),
  reviewReason: ReviewReasonSchema.nullable(),
  chainId: ChainIdSchema,
  token: TokenInfoSchema,
  amount: PositiveBaseUnitsSchema,
  buyerAddress: AddressSchema,
  receivingAddress: AddressSchema,
  createdAt: UnixSecondsSchema,
  expiresAt: UnixSecondsSchema,
  graceSeconds: z.number().int().nonnegative(),
  /** Server clock; the wallet countdown uses `expiresAt - serverNow` plus local elapsed time. */
  serverNow: UnixSecondsSchema,
  /** Latest attempt (highest seq), resolved or not; `null` before the first attempt. */
  attempt: AttemptSchema.nullable(),
  confirmations: ConfirmationsSchema,
  /** Tx hash of the transfer that paid the invoice (PAID only). */
  paidTxHash: HashSchema.nullable(),
  fulfillment: FulfillmentSchema.nullable(),
});
export type Invoice = z.infer<typeof InvoiceSchema>;

/** 201 from POST /invoices: the invoice plus the one-time checkout token and link. */
export const CreateInvoiceResponseSchema = InvoiceSchema.extend({
  checkoutToken: z.string().min(16),
  /** `http://localhost:5173/pay/<invoiceId>#<checkoutToken>` */
  checkoutUrl: z.string().url(),
});
export type CreateInvoiceResponse = z.infer<typeof CreateInvoiceResponseSchema>;

/** GET /invoices/:id/status (small poll payload; ETag + optional ?waitSeconds long-poll). */
export const InvoiceStatusSchema = z.object({
  id: InvoiceIdSchema,
  state: InvoiceStateSchema,
  stateVersion: z.number().int().nonnegative(),
  reviewReason: ReviewReasonSchema.nullable(),
  attempt: AttemptSummarySchema.nullable(),
  confirmations: ConfirmationsSchema,
  fulfilled: z.boolean(),
  expiresAt: UnixSecondsSchema,
  serverNow: UnixSecondsSchema,
});
export type InvoiceStatus = z.infer<typeof InvoiceStatusSchema>;

export const InvoiceStatusQuerySchema = z.object({
  waitSeconds: z.coerce.number().int().min(0).max(30).optional(),
});
export type InvoiceStatusQuery = z.infer<typeof InvoiceStatusQuerySchema>;

// ---------------------------------------------------------------------------
// Attempt requests / responses
// ---------------------------------------------------------------------------

/** POST /invoices/:id/attempts (start or resume). 201 new / 200 resumed (header `Attempt-Resumed: true`). */
export const StartAttemptRequestSchema = z.object({
  sender: AddressSchema,
  chainId: ChainIdSchema,
});
export type StartAttemptRequest = z.infer<typeof StartAttemptRequestSchema>;
export const StartAttemptResponseSchema = AttemptSchema;
export type StartAttemptResponse = Attempt;

/** GET /attempts/:id */
export const GetAttemptResponseSchema = AttemptSchema;

export const RpcErrorSchema = z.object({
  code: z.number().int(),
  message: z.string(),
  data: z.unknown().optional(),
});
export type RpcError = z.infer<typeof RpcErrorSchema>;

/** PATCH /attempts/:id */
export const PatchAttemptSignedSchema = z.object({
  event: z.literal('signed'),
  userOp: SignedUserOperationSchema,
  userOpHash: HashSchema,
});
export const PatchAttemptClientSubmittedSchema = z.object({
  event: z.literal('client_submitted'),
  bundlerReturnedHash: HashSchema,
});
export const PatchAttemptClientSubmitFailedSchema = z.object({
  event: z.literal('client_submit_failed'),
  rpcError: RpcErrorSchema,
});
export const PatchAttemptRequestSchema = z.discriminatedUnion('event', [
  PatchAttemptSignedSchema,
  PatchAttemptClientSubmittedSchema,
  PatchAttemptClientSubmitFailedSchema,
]);
export type PatchAttemptRequest = z.infer<typeof PatchAttemptRequestSchema>;
export const PatchAttemptResponseSchema = AttemptSchema;

/** POST /attempts/:id/submit → 202. `bundlerAck:false` = bundler call timed out; the worker keeps reconciling. */
export const SubmitAttemptRequestSchema = z.object({}).strict();
export type SubmitAttemptRequest = z.infer<typeof SubmitAttemptRequestSchema>;
export const SubmitAttemptResponseSchema = z.object({
  id: AttemptIdSchema,
  state: AttemptStateSchema,
  userOpHash: HashSchema,
  bundlerAck: z.boolean(),
});
export type SubmitAttemptResponse = z.infer<typeof SubmitAttemptResponseSchema>;

// ---------------------------------------------------------------------------
// Sponsorship (POST /sponsor, REST alias of ERC-7677 pm_getPaymasterStubData / pm_getPaymasterData)
// ---------------------------------------------------------------------------

export const SponsorModeSchema = z.enum(['stub', 'final']);
export type SponsorMode = z.infer<typeof SponsorModeSchema>;

export const SponsorRequestSchema = z.object({
  invoiceId: InvoiceIdSchema,
  attemptId: AttemptIdSchema,
  /** `stub` = pm_getPaymasterStubData (checks 1–9, dummy signature, no budget); `final` = pm_getPaymasterData. */
  mode: SponsorModeSchema.default('final'),
  entryPoint: AddressSchema,
  chainId: ChainIdSchema,
  userOperation: UnsignedUserOperationSchema,
});
export type SponsorRequest = z.input<typeof SponsorRequestSchema>;
export type SponsorRequestParsed = z.output<typeof SponsorRequestSchema>;

/** ERC-7677 result (v0.7+/v0.8 shape) plus the signed validity window. Denials use the error envelope with a SponsorDenyCode. */
export const SponsorResponseSchema = z.object({
  paymaster: AddressSchema,
  paymasterData: HexSchema,
  paymasterVerificationGasLimit: HexQuantitySchema,
  paymasterPostOpGasLimit: HexQuantitySchema,
  validAfter: UnixSecondsSchema,
  validUntil: UnixSecondsSchema,
  /** ERC-7677 stub field: false for stub data (re-request final data before signing). */
  isFinal: z.boolean(),
  sponsor: z.object({ name: z.string(), icon: z.string().optional() }),
  /** sponsorship_ledger row id (final only). */
  sponsorshipId: z.number().int().positive().nullable(),
});
export type SponsorResponse = z.infer<typeof SponsorResponseSchema>;

// ---------------------------------------------------------------------------
// Merchant
// ---------------------------------------------------------------------------

export const VerifiedTransferSchema = z.object({
  id: z.number().int().positive(),
  chainId: ChainIdSchema,
  txHash: HashSchema,
  logIndex: z.number().int().nonnegative(),
  blockNumber: z.number().int().nonnegative(),
  blockHash: HashSchema,
  blockTimestamp: UnixSecondsSchema,
  tokenAddress: AddressSchema,
  from: AddressSchema,
  to: AddressSchema,
  amount: BaseUnitsSchema,
  userOpHash: HashSchema.nullable(),
  attemptId: AttemptIdSchema.nullable(),
  /** Set when the transfer relates to the invoice; NULL for UNMATCHED_*. */
  invoiceId: InvoiceIdSchema.nullable(),
  /** Set for UNMATCHED_* (the invoice whose address it touched). */
  candidateInvoiceId: InvoiceIdSchema.nullable(),
  classification: TransferClassificationSchema,
  source: TransferSourceSchema,
  confirmations: z.number().int().nonnegative(),
  recordedAt: UnixSecondsSchema,
  explorerUrl: z.string().url().nullable(),
});
export type VerifiedTransfer = z.infer<typeof VerifiedTransferSchema>;

export const AuditEventSchema = z.object({
  id: z.number().int().positive(),
  at: UnixSecondsSchema,
  actor: z.string(),
  entityType: z.string(),
  entityId: z.string(),
  event: z.string(),
  fromState: z.string().nullable(),
  toState: z.string().nullable(),
  correlationId: z.string().nullable(),
  data: z.record(z.string(), z.unknown()),
});
export type AuditEvent = z.infer<typeof AuditEventSchema>;

export const MerchantInvoiceListQuerySchema = z.object({
  state: InvoiceStateSchema.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().min(1).optional(),
});
export type MerchantInvoiceListQuery = z.input<typeof MerchantInvoiceListQuerySchema>;

export const MerchantInvoiceSummarySchema = z.object({
  id: InvoiceIdSchema,
  externalRef: z.string().nullable(),
  description: z.string().nullable(),
  state: InvoiceStateSchema,
  chainId: ChainIdSchema,
  expectedAmount: PositiveBaseUnitsSchema,
  /** Sum of related verified_transfers (excluding UNMATCHED_*); `null` when there are none. */
  verifiedAmount: BaseUnitsSchema.nullable(),
  /** verified − expected; `null` when there is no verified amount. */
  difference: SignedBaseUnitsSchema.nullable(),
  reviewReason: ReviewReasonSchema.nullable(),
  attempts: z.number().int().nonnegative(),
  /** Non-EXACT classifications seen on this invoice (incl. UNMATCHED_* candidates), deduplicated. */
  exceptions: z.array(TransferClassificationSchema),
  explorerUrl: z.string().url().nullable(),
  fulfilled: z.boolean(),
  createdAt: UnixSecondsSchema,
  expiresAt: UnixSecondsSchema,
});
export type MerchantInvoiceSummary = z.infer<typeof MerchantInvoiceSummarySchema>;

export const MerchantInvoiceListResponseSchema = z.object({
  items: z.array(MerchantInvoiceSummarySchema),
  nextCursor: z.string().nullable(),
});
export type MerchantInvoiceListResponse = z.infer<typeof MerchantInvoiceListResponseSchema>;

/** GET /merchant/invoices/:id */
export const MerchantInvoiceDetailSchema = z.object({
  invoice: InvoiceSchema,
  summary: MerchantInvoiceSummarySchema,
  attempts: z.array(AttemptSchema),
  /** Related transfers AND UNMATCHED_* transfers whose candidate is this invoice. */
  transfers: z.array(VerifiedTransferSchema),
  fulfillment: FulfillmentSchema.nullable(),
  audit: z.array(AuditEventSchema),
});
export type MerchantInvoiceDetail = z.infer<typeof MerchantInvoiceDetailSchema>;

// ---------------------------------------------------------------------------
// Health
// ---------------------------------------------------------------------------

export const HealthResponseSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  db: z.object({ ok: z.boolean(), walMode: z.boolean() }),
  chain: z.object({
    chainId: ChainIdSchema,
    head: z.number().int().nonnegative().nullable(),
    headAgeSec: z.number().nonnegative().nullable(),
  }),
  bundler: z.object({ ok: z.boolean(), entryPoint: AddressSchema }),
  worker: z.object({
    reconciler: z.object({
      holder: z.string().nullable(),
      heartbeatAgeSec: z.number().nonnegative().nullable(),
    }),
    scanner: z.object({
      cursor: z.number().int().nonnegative().nullable(),
      lagBlocks: z.number().int().nullable(),
    }),
  }),
  queues: z.object({
    unresolvedAttempts: z.number().int().nonnegative(),
    unknownAttempts: z.number().int().nonnegative(),
    needsReview: z.number().int().nonnegative(),
  }),
  /** Present only on packages/mock-api so UIs can show a "mock backend" badge. */
  mock: z.object({ scenario: z.string() }).optional(),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;
