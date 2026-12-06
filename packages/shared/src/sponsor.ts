/**
 * Sponsorship (paymaster policy) deny codes.
 * Source: docs/sections/01-chain-and-sponsorship.md §4.3 and docs/sections/03-frontend.md §6.
 */
import type { AttemptState } from './states.js';

export const SponsorDenyCode = [
  'SPONSOR_DENIED_SENDER',
  'SPONSOR_DENIED_CALLDATA',
  'SPONSOR_DENIED_VALUE',
  'SPONSOR_DENIED_TOKEN',
  'SPONSOR_DENIED_RECIPIENT',
  'SPONSOR_DENIED_AMOUNT',
  'SPONSOR_DENIED_INITCODE',
  'SPONSOR_INVOICE_INACTIVE',
  'SPONSOR_ATTEMPT_IN_FLIGHT',
  'SPONSOR_CAP_EXCEEDED',
  'SPONSOR_BUDGET_EXHAUSTED',
  'SPONSOR_UNAVAILABLE',
] as const;
export type SponsorDenyCode = (typeof SponsorDenyCode)[number];

export interface SponsorDenyInfo {
  /** HTTP status of the REST alias `POST /sponsor`. */
  httpStatus: number;
  /** JSON-RPC error code of `/paymaster/rpc` (ERC-7677). */
  rpcCode: number;
  /**
   * Attempt state after a `pm_getPaymasterData` (final) denial.
   * `null` = the attempt is left unchanged (CREATED stays CREATED, retry allowed / resume existing).
   */
  attemptStateAfter: Extract<AttemptState, 'REJECTED_SPONSORSHIP'> | null;
  /** Whether the wallet may offer "Try again" on the same attempt. */
  retryable: boolean;
}

export const SPONSOR_DENY_INFO: Readonly<Record<SponsorDenyCode, SponsorDenyInfo>> = {
  SPONSOR_DENIED_SENDER: { httpStatus: 403, rpcCode: -32001, attemptStateAfter: 'REJECTED_SPONSORSHIP', retryable: false },
  SPONSOR_DENIED_CALLDATA: { httpStatus: 403, rpcCode: -32002, attemptStateAfter: 'REJECTED_SPONSORSHIP', retryable: false },
  SPONSOR_DENIED_VALUE: { httpStatus: 403, rpcCode: -32003, attemptStateAfter: 'REJECTED_SPONSORSHIP', retryable: false },
  SPONSOR_DENIED_TOKEN: { httpStatus: 403, rpcCode: -32004, attemptStateAfter: 'REJECTED_SPONSORSHIP', retryable: false },
  SPONSOR_DENIED_RECIPIENT: { httpStatus: 403, rpcCode: -32005, attemptStateAfter: 'REJECTED_SPONSORSHIP', retryable: false },
  SPONSOR_DENIED_AMOUNT: { httpStatus: 403, rpcCode: -32006, attemptStateAfter: 'REJECTED_SPONSORSHIP', retryable: false },
  SPONSOR_DENIED_INITCODE: { httpStatus: 403, rpcCode: -32007, attemptStateAfter: 'REJECTED_SPONSORSHIP', retryable: false },
  SPONSOR_INVOICE_INACTIVE: { httpStatus: 409, rpcCode: -32010, attemptStateAfter: 'REJECTED_SPONSORSHIP', retryable: false },
  SPONSOR_ATTEMPT_IN_FLIGHT: { httpStatus: 409, rpcCode: -32011, attemptStateAfter: null, retryable: false },
  SPONSOR_CAP_EXCEEDED: { httpStatus: 422, rpcCode: -32020, attemptStateAfter: 'REJECTED_SPONSORSHIP', retryable: false },
  SPONSOR_BUDGET_EXHAUSTED: { httpStatus: 503, rpcCode: -32021, attemptStateAfter: 'REJECTED_SPONSORSHIP', retryable: false },
  SPONSOR_UNAVAILABLE: { httpStatus: 503, rpcCode: -32030, attemptStateAfter: null, retryable: true },
};

export function isSponsorDenyCode(v: unknown): v is SponsorDenyCode {
  return typeof v === 'string' && (SponsorDenyCode as readonly string[]).includes(v);
}

/** SimpleAccount `execute(address,uint256,bytes)` selector; the only allowed outer call. */
export const SIMPLE_ACCOUNT_EXECUTE_SELECTOR = '0xb61d27f6' as const;
/** ERC-20 `transfer(address,uint256)` selector. */
export const ERC20_TRANSFER_SELECTOR = '0xa9059cbb' as const;
