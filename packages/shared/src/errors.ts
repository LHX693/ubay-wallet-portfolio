/**
 * API error codes and the error envelope.
 * Source: docs/sections/02-backend-and-reconciliation.md §3.
 * Envelope: `{"error":{"code":"INVOICE_EXPIRED","message":"...","details":{}}}`
 */
import { SponsorDenyCode } from './sponsor.js';

export const CoreApiErrorCode = [
  // generic
  'VALIDATION_FAILED',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'INTERNAL_ERROR',
  // idempotency
  'IDEMPOTENCY_KEY_REQUIRED',
  'IDEMPOTENCY_IN_PROGRESS',
  'IDEMPOTENCY_KEY_REUSED',
  // invoices
  'INVOICE_NOT_FOUND',
  'EXTERNAL_REF_EXISTS',
  'INVOICE_NOT_PAYABLE',
  'INVOICE_EXPIRED',
  // attempts
  'ATTEMPT_NOT_FOUND',
  'SENDER_MISMATCH',
  'WRONG_CHAIN',
  'ATTEMPT_STATE_CONFLICT',
  'USEROP_HASH_MISMATCH',
  'CALLDATA_NOT_INVOICE',
  'SPONSORSHIP_NOT_APPROVED',
  'ATTEMPT_NOT_SIGNED',
  'SPONSORSHIP_REJECTED',
  // webhooks
  'WEBHOOK_SIGNATURE_INVALID',
] as const;
export type CoreApiErrorCode = (typeof CoreApiErrorCode)[number];

/** Every code the API may put in `error.code` (core codes plus sponsorship deny codes from POST /sponsor). */
export const ApiErrorCode = [...CoreApiErrorCode, ...SponsorDenyCode] as const;
export type ApiErrorCode = (typeof ApiErrorCode)[number];

/** Default HTTP status per core code (sponsor codes: see SPONSOR_DENY_INFO). */
export const API_ERROR_HTTP_STATUS: Readonly<Record<CoreApiErrorCode, number>> = {
  VALIDATION_FAILED: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  INTERNAL_ERROR: 500,
  IDEMPOTENCY_KEY_REQUIRED: 400,
  IDEMPOTENCY_IN_PROGRESS: 409,
  IDEMPOTENCY_KEY_REUSED: 422,
  INVOICE_NOT_FOUND: 404,
  EXTERNAL_REF_EXISTS: 409,
  INVOICE_NOT_PAYABLE: 409,
  INVOICE_EXPIRED: 410,
  ATTEMPT_NOT_FOUND: 404,
  SENDER_MISMATCH: 422,
  WRONG_CHAIN: 422,
  ATTEMPT_STATE_CONFLICT: 409,
  USEROP_HASH_MISMATCH: 422,
  CALLDATA_NOT_INVOICE: 422,
  SPONSORSHIP_NOT_APPROVED: 422,
  ATTEMPT_NOT_SIGNED: 409,
  SPONSORSHIP_REJECTED: 502,
  WEBHOOK_SIGNATURE_INVALID: 401,
};

/** Errors raised by the client itself (never sent by the server). */
export const ClientErrorCode = ['NETWORK_ERROR', 'INVALID_RESPONSE'] as const;
export type ClientErrorCode = (typeof ClientErrorCode)[number];

export function isApiErrorCode(v: unknown): v is ApiErrorCode {
  return typeof v === 'string' && (ApiErrorCode as readonly string[]).includes(v);
}
