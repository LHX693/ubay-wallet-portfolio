import { ulid } from 'ulid';

/** Crockford base32 ULID (26 chars, no I, L, O, U). */
export const ULID_RE_SOURCE = '[0-9A-HJKMNP-TV-Z]{26}';
export const INVOICE_ID_RE = new RegExp(`^inv_${ULID_RE_SOURCE}$`);
export const ATTEMPT_ID_RE = new RegExp(`^att_${ULID_RE_SOURCE}$`);

export type InvoiceId = `inv_${string}`;
export type AttemptId = `att_${string}`;

export function newInvoiceId(seedTime?: number): InvoiceId {
  return `inv_${ulid(seedTime)}`;
}

export function newAttemptId(seedTime?: number): AttemptId {
  return `att_${ulid(seedTime)}`;
}
