import { translate as tr } from '@ubay/shared';
/**
 * Pure mapping from API state (+ local flow step) to what the wallet shows (section 03 §3).
 * The API is the only source of truth: a userOpHash or local success never yields "receipt".
 */
import type { AttemptState, InvoiceState } from '@ubay/shared';

export type PayView =
  | 'review' // AWAITING_PAYMENT, no attempt (or CREATED after reload: needs a deliberate tap)
  | 'preparing' // CREATED (busy) / SIGNED
  | 'submitted' // SUBMITTED, before inclusion
  | 'confirming' // INCLUDED_SUCCESS, x/N
  | 'checking' // UNKNOWN (or included-but-reverted awaiting resolution)
  | 'receipt' // PAID only
  | 'needs_review'
  | 'expired'
  | 'failed_reverted'
  | 'failed_dropped'
  | 'sponsor_error'; // REJECTED_SPONSORSHIP, or SPONSOR_UNAVAILABLE on a CREATED attempt

export interface ViewInput {
  invoiceState: InvoiceState;
  attemptState: AttemptState | null;
  /** Last sponsorship error code seen in this session for the current attempt. */
  sponsorErrorCode?: string | null;
  /** Local countdown reached 0 (server-time adjusted). */
  expiredLocally?: boolean;
  /** A local step (sponsor/sign/patch/submit) is running right now. */
  busy?: boolean;
}

export interface ViewResult {
  view: PayView;
  /** "Try again" allowed per section 03 §4. */
  canTryAgain: boolean;
  /** "Sign & Pay" may be enabled (other preconditions like balance are checked by the screen). */
  canSign: boolean;
  /** Attempt is unresolved → any pay button must stay disabled. */
  attemptUnresolved: boolean;
}

const UNRESOLVED: readonly AttemptState[] = ['CREATED', 'SIGNED', 'SUBMITTED', 'UNKNOWN', 'INCLUDED_SUCCESS'];

export function derivePayView(input: ViewInput): ViewResult {
  const { invoiceState, attemptState, sponsorErrorCode, expiredLocally, busy } = input;
  const attemptUnresolved =
    attemptState !== null &&
    (UNRESOLVED.includes(attemptState) ||
      // INCLUDED_REVERTED is resolved only at depth; while invoice is CONFIRMING treat as unresolved.
      (attemptState === 'INCLUDED_REVERTED' && invoiceState === 'CONFIRMING'));

  const base = { canTryAgain: false, canSign: false, attemptUnresolved };

  switch (invoiceState) {
    case 'PAID':
      return { ...base, view: 'receipt' };
    case 'NEEDS_REVIEW':
      return { ...base, view: 'needs_review' };
    case 'EXPIRED':
      return { ...base, view: 'expired' };
    case 'CONFIRMING':
      if (attemptState === 'INCLUDED_SUCCESS') return { ...base, view: 'confirming' };
      if (attemptState === 'SUBMITTED' || attemptState === 'SIGNED' || attemptState === null)
        return { ...base, view: 'submitted' };
      return { ...base, view: 'checking' };
    case 'AWAITING_PAYMENT':
      break;
  }

  const notExpired = !expiredLocally;
  switch (attemptState) {
    case null:
      if (!notExpired) return { ...base, view: 'expired' };
      return { ...base, view: 'review', canSign: true };
    case 'CREATED':
      if (busy) return { ...base, view: 'preparing' };
      if (sponsorErrorCode === 'SPONSOR_UNAVAILABLE')
        return { ...base, view: 'sponsor_error', canTryAgain: notExpired };
      if (!notExpired) return { ...base, view: 'expired' };
      // CREATED with no signature → review again; buyer must tap deliberately.
      return { ...base, view: 'review', canSign: true };
    case 'SIGNED':
      return { ...base, view: 'preparing' };
    case 'SUBMITTED':
      return { ...base, view: 'submitted' };
    case 'UNKNOWN':
      return { ...base, view: 'checking' };
    case 'INCLUDED_SUCCESS':
      return { ...base, view: 'confirming' };
    case 'INCLUDED_REVERTED':
      return { ...base, view: 'failed_reverted', canTryAgain: notExpired };
    case 'DROPPED':
      return { ...base, view: 'failed_dropped', canTryAgain: notExpired };
    case 'REJECTED_SPONSORSHIP':
      // A denied payment is never retried (only SPONSOR_UNAVAILABLE, which leaves the attempt CREATED).
      return { ...base, view: 'sponsor_error' };
  }
}

/** What to do automatically when the pay screen mounts / reloads (section 03 §4). Never signs. */
export type ResumeAction = 'none' | 'review' | 'submit' | 'poll';

export function resumeAction(invoiceState: InvoiceState, attemptState: AttemptState | null): ResumeAction {
  if (invoiceState === 'PAID' || invoiceState === 'NEEDS_REVIEW' || invoiceState === 'EXPIRED') return 'none';
  switch (attemptState) {
    case null:
    case 'CREATED':
      return 'review';
    case 'SIGNED':
      return 'submit'; // re-submit the SAME signed op stored server-side; never re-sign
    case 'SUBMITTED':
    case 'UNKNOWN':
    case 'INCLUDED_SUCCESS':
      return 'poll';
    case 'INCLUDED_REVERTED':
      return invoiceState === 'CONFIRMING' ? 'poll' : 'none';
    case 'DROPPED':
    case 'REJECTED_SPONSORSHIP':
      return 'none';
  }
}

export interface ViewCopy {
  icon: '●' | '◌' | '✓' | '!' | '✕' | '–';
  heading: string;
}

/** Headline per view. Only `receipt` (invoice PAID) may contain "Paid"/"Complete"/"Success". */
export const VIEW_COPY: Readonly<Record<PayView, ViewCopy>> = {
  review: { icon: '●', heading: 'Review payment' },
  preparing: { icon: '◌', heading: 'Preparing payment…' },
  submitted: { icon: '◌', heading: 'Submitted – waiting to be included' },
  confirming: { icon: '◌', heading: 'Confirming payment…' },
  checking: { icon: '◌', heading: 'Checking payment status…' },
  receipt: { icon: '✓', heading: 'Paid' },
  needs_review: { icon: '!', heading: 'Payment received – merchant is reviewing' },
  expired: { icon: '–', heading: 'This invoice has expired' },
  failed_reverted: { icon: '✕', heading: 'Payment failed' },
  failed_dropped: { icon: '✕', heading: 'Payment not included' },
  sponsor_error: { icon: '✕', heading: 'Payment not sponsored' },
};

export function confirmingText(current?: number | null, required?: number | null): string {
  return current != null && required != null
    ? tr("Confirming payment… {p0}/{p1}", { p0: Math.min(current, required), p1: required })
    : 'Confirming payment…';
}
