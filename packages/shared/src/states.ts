/**
 * State enums shared by services/api, services/worker, packages/mock-api and the apps.
 * Source: docs/sections/02-backend-and-reconciliation.md §1–§2.
 */

export const InvoiceState = ['AWAITING_PAYMENT', 'CONFIRMING', 'PAID', 'NEEDS_REVIEW', 'EXPIRED'] as const;
export type InvoiceState = (typeof InvoiceState)[number];

export const AttemptState = [
  'CREATED',
  'SIGNED',
  'SUBMITTED',
  'INCLUDED_SUCCESS',
  'INCLUDED_REVERTED',
  'DROPPED',
  'REJECTED_SPONSORSHIP',
  'UNKNOWN',
] as const;
export type AttemptState = (typeof AttemptState)[number];

export const TransferClassification = [
  'EXACT',
  'UNDERPAID',
  'OVERPAID',
  'LATE',
  'DUPLICATE_AFTER_PAID',
  'EXTRA_ON_REVIEW',
  'UNMATCHED_WRONG_TOKEN',
  'UNMATCHED_WRONG_SENDER',
  'UNMATCHED_WRONG_DESTINATION',
] as const;
export type TransferClassification = (typeof TransferClassification)[number];

/** Classifications that never relate a transfer to an invoice (`invoice_id` NULL, `candidate_invoice_id` set). */
export const UNMATCHED_CLASSIFICATIONS = [
  'UNMATCHED_WRONG_TOKEN',
  'UNMATCHED_WRONG_SENDER',
  'UNMATCHED_WRONG_DESTINATION',
] as const satisfies readonly TransferClassification[];

/** `invoices.review_reason` values that move an invoice to NEEDS_REVIEW (I6–I8). */
export const ReviewReason = ['UNDERPAID', 'OVERPAID', 'LATE'] as const;
export type ReviewReason = (typeof ReviewReason)[number];

export const TransferSource = ['ATTEMPT_RECEIPT', 'ADDRESS_SCAN'] as const;
export type TransferSource = (typeof TransferSource)[number];

export const FulfillmentKind = ['DEMO_UNLOCK'] as const;
export type FulfillmentKind = (typeof FulfillmentKind)[number];

/** Invoice states that never move again in P0 (EXPIRED can still go to NEEDS_REVIEW via I8). */
export const TERMINAL_INVOICE_STATES = ['PAID', 'NEEDS_REVIEW', 'EXPIRED'] as const satisfies readonly InvoiceState[];

/** Attempt states that are always resolved (`resolved_at` set). INCLUDED_* resolve only at the confirmation depth. */
export const RESOLVED_ATTEMPT_STATES = ['DROPPED', 'REJECTED_SPONSORSHIP'] as const satisfies readonly AttemptState[];

/** Attempt states during which the buyer must never be asked to sign again. */
export const IN_FLIGHT_ATTEMPT_STATES = [
  'SIGNED',
  'SUBMITTED',
  'UNKNOWN',
  'INCLUDED_SUCCESS',
  'INCLUDED_REVERTED',
] as const satisfies readonly AttemptState[];

export function isInvoiceState(v: unknown): v is InvoiceState {
  return typeof v === 'string' && (InvoiceState as readonly string[]).includes(v);
}

export function isAttemptState(v: unknown): v is AttemptState {
  return typeof v === 'string' && (AttemptState as readonly string[]).includes(v);
}

export function isUnmatched(c: TransferClassification): boolean {
  return (UNMATCHED_CLASSIFICATIONS as readonly string[]).includes(c);
}
