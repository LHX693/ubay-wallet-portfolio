/**
 * The ONE map of user-facing status copy (docs/sections/03-frontend.md §3, §6).
 * Rule: wording containing "Paid", "Complete" or "Success" is used only for invoice state PAID.
 * A unit test enforces this. This module is the single owner of state labels, badge mapping and
 * error copy; the wallet and merchant apps import it from `@ubay/shared` (there is no second copy in
 * `@ubay/brand`).
 */
import type { SponsorDenyCode } from './sponsor.js';
import type { AttemptState, InvoiceState, ReviewReason, TransferClassification } from './states.js';

export type StatusTone = 'neutral' | 'progress' | 'success' | 'warning' | 'danger';

/** `.ubay-badge--<variant>` in @ubay/brand/base.css. */
export type BadgeVariant = 'awaiting' | 'confirming' | 'paid' | 'review' | 'expired' | 'failed' | 'neutral';

/** Text-equivalent icon (colour is never the only signal). */
export type StatusIcon = '●' | '◌' | '✓' | '!' | '✕' | '–';

export interface StatusCopy {
  /** Short label for badges, table cells and headlines. */
  label: string;
  tone: StatusTone;
  badge: BadgeVariant;
  icon: StatusIcon;
}

/** Invoice state → label/badge (PRODUCT_DESIGN.md §7). */
export const INVOICE_STATUS_COPY: Readonly<Record<InvoiceState, StatusCopy>> = {
  AWAITING_PAYMENT: { label: 'Awaiting payment', tone: 'neutral', badge: 'awaiting', icon: '●' },
  CONFIRMING: { label: 'Confirming', tone: 'progress', badge: 'confirming', icon: '◌' },
  PAID: { label: 'Paid', tone: 'success', badge: 'paid', icon: '✓' },
  NEEDS_REVIEW: { label: 'Needs review', tone: 'warning', badge: 'review', icon: '!' },
  EXPIRED: { label: 'Expired', tone: 'danger', badge: 'expired', icon: '–' },
};

/** Attempt state as the BUYER sees it (wallet sub-state / live region). */
export const ATTEMPT_STATUS_COPY: Readonly<Record<AttemptState, StatusCopy>> = {
  CREATED: { label: 'Preparing payment', tone: 'progress', badge: 'neutral', icon: '●' },
  SIGNED: { label: 'Preparing payment', tone: 'progress', badge: 'awaiting', icon: '●' },
  SUBMITTED: { label: 'Submitted – waiting to be included', tone: 'progress', badge: 'confirming', icon: '◌' },
  // Included and executed, but NOT yet confirmed: never call this "success" in the UI.
  INCLUDED_SUCCESS: { label: 'Confirming', tone: 'progress', badge: 'confirming', icon: '◌' },
  INCLUDED_REVERTED: { label: 'Payment failed', tone: 'danger', badge: 'failed', icon: '✕' },
  DROPPED: { label: 'Payment not included', tone: 'danger', badge: 'failed', icon: '✕' },
  REJECTED_SPONSORSHIP: { label: 'Payment not sponsored', tone: 'danger', badge: 'failed', icon: '✕' },
  UNKNOWN: { label: 'Checking payment status', tone: 'progress', badge: 'confirming', icon: '◌' },
};

/**
 * Attempt state as the MERCHANT sees it in the dashboard Attempts list (PRODUCT_DESIGN.md §7).
 * Never used as the invoice headline. "Included – operation succeeded" deliberately does not
 * match PAID_ONLY_WORDING.
 */
export const ATTEMPT_AUDIT_COPY: Readonly<Record<AttemptState, StatusCopy>> = {
  CREATED: { label: 'Created', tone: 'neutral', badge: 'neutral', icon: '●' },
  SIGNED: { label: 'Signed', tone: 'neutral', badge: 'awaiting', icon: '●' },
  SUBMITTED: { label: 'Submitted', tone: 'progress', badge: 'confirming', icon: '◌' },
  INCLUDED_SUCCESS: { label: 'Included – operation succeeded', tone: 'progress', badge: 'confirming', icon: '◌' },
  INCLUDED_REVERTED: { label: 'Included – operation reverted', tone: 'danger', badge: 'failed', icon: '✕' },
  DROPPED: { label: 'Dropped', tone: 'danger', badge: 'failed', icon: '✕' },
  REJECTED_SPONSORSHIP: { label: 'Sponsorship denied', tone: 'danger', badge: 'failed', icon: '✕' },
  UNKNOWN: { label: 'Checking status', tone: 'progress', badge: 'confirming', icon: '◌' },
};

export const REVIEW_REASON_COPY: Readonly<Record<ReviewReason, string>> = {
  UNDERPAID: 'Underpayment – less than the invoice amount was received',
  OVERPAID: 'Overpayment – more than the invoice amount was received',
  LATE: 'Received after expiry',
};

export const TRANSFER_CLASSIFICATION_COPY: Readonly<Record<TransferClassification, string>> = {
  EXACT: 'Exact amount',
  UNDERPAID: 'Underpayment',
  OVERPAID: 'Overpayment',
  LATE: 'Received after expiry',
  DUPLICATE_AFTER_PAID: 'Extra payment (flagged)',
  EXTRA_ON_REVIEW: 'Extra transfer while under review',
  UNMATCHED_WRONG_TOKEN: 'Unmatched transfer – wrong token',
  UNMATCHED_WRONG_SENDER: 'Unmatched transfer – unexpected payer',
  UNMATCHED_WRONG_DESTINATION: 'Unmatched transfer – wrong recipient',
};

/** Shown only where it is known to be true (pre-sign errors, sponsorship denials, REVERTED, DROPPED). */
export const NOTHING_MOVED = 'Nothing was sent and you were not charged.' as const;

export interface ErrorCopy {
  heading: string;
  body: string;
  /** The one primary action. */
  action: 'Back to merchant' | 'Try again' | 'Back to wallet' | 'Reload';
  /** Whether "Try again" is a valid action for this code (section 03 §4). */
  retryable: boolean;
}

const notSponsored = (body: string): ErrorCopy => ({
  heading: 'Payment not sponsored',
  body: `${body} ${NOTHING_MOVED}`,
  action: 'Back to merchant',
  retryable: false,
});

/** Wallet error screens per sponsorship deny code (PRODUCT_DESIGN.md §5 W6, word for word). */
export const SPONSOR_ERROR_COPY: Readonly<Record<SponsorDenyCode, ErrorCopy>> = {
  SPONSOR_DENIED_SENDER: notSponsored('Ubay only sponsors payments from the account this invoice was issued to.'),
  SPONSOR_DENIED_CALLDATA: notSponsored("Ubay only sponsors the exact invoice transfer. This request didn't match, so it was stopped."),
  SPONSOR_DENIED_VALUE: notSponsored("Ubay doesn't sponsor payments that also send ETH."),
  SPONSOR_DENIED_TOKEN: notSponsored('Ubay only sponsors DEMOUSD invoice payments.'),
  SPONSOR_DENIED_RECIPIENT: notSponsored("The recipient didn't match this invoice's receiving address."),
  SPONSOR_DENIED_AMOUNT: notSponsored("The amount didn't match this invoice."),
  SPONSOR_DENIED_INITCODE: notSponsored("Ubay couldn't sponsor setting up this account."),
  SPONSOR_INVOICE_INACTIVE: {
    heading: 'This invoice is no longer open',
    body: `It has expired or already has a payment. ${NOTHING_MOVED}`,
    action: 'Back to merchant',
    retryable: false,
  },
  SPONSOR_ATTEMPT_IN_FLIGHT: {
    heading: 'A payment is already in progress',
    body: "We found an earlier payment for this invoice and are checking its status. Please don't pay again.",
    action: 'Reload',
    retryable: false,
  },
  SPONSOR_CAP_EXCEEDED: notSponsored('This payment needs more gas than Ubay sponsors for a single payment.'),
  SPONSOR_BUDGET_EXHAUSTED: {
    heading: 'Sponsorship paused',
    body: `Ubay's demo gas budget has run out for now. ${NOTHING_MOVED} Please try again later.`,
    action: 'Back to merchant',
    retryable: false,
  },
  SPONSOR_UNAVAILABLE: {
    heading: 'Sponsor not reachable',
    body: `We couldn't reach Ubay's gas sponsor. ${NOTHING_MOVED} You can try again – you'll review the payment before signing.`,
    action: 'Try again',
    retryable: true,
  },
};

/** Submit-time rejection by the bundler/paymaster (502 SPONSORSHIP_REJECTED) and unknown deny codes. */
export const SPONSOR_FALLBACK_COPY = {
  SPONSORSHIP_REJECTED: {
    heading: 'Sponsorship unavailable',
    body: `Ubay's gas sponsor rejected this payment before it reached the network. ${NOTHING_MOVED}`,
    action: 'Back to merchant',
    retryable: false,
  },
  UNKNOWN: notSponsored('Ubay could not sponsor this payment.'),
} as const satisfies Record<string, ErrorCopy>;

/** Wallet error screens for resolved attempts / expiry (PRODUCT_DESIGN.md §5 W6). */
export const ATTEMPT_ERROR_COPY = {
  EXPIRED: {
    heading: 'This invoice has expired',
    body: 'The payment window closed. Nothing was sent. Ask the merchant for a new invoice.',
    action: 'Back to merchant',
    retryable: false,
  },
  INCLUDED_REVERTED: {
    heading: 'Payment failed',
    body: 'The network rejected the transfer. Your DEMOUSD was not moved and you were not charged gas.',
    action: 'Try again',
    retryable: true,
  },
  DROPPED: {
    heading: 'Payment not included',
    body: "The payment wasn't picked up by the network. Your DEMOUSD was not moved and you were not charged gas.",
    action: 'Try again',
    retryable: true,
  },
} as const satisfies Record<string, ErrorCopy>;

/** Wallet error screens for API / client errors (PRODUCT_DESIGN.md §5 W6). */
export const API_ERROR_COPY = {
  INVOICE_EXPIRED: ATTEMPT_ERROR_COPY.EXPIRED,
  WRONG_CHAIN: {
    heading: 'Wrong network',
    body: 'This invoice is for a different network or token. Signing is blocked, so nothing was sent.',
    action: 'Back to merchant',
    retryable: false,
  },
  SENDER_MISMATCH: {
    heading: 'Different account',
    body: 'This invoice was issued to a different account. Signing is blocked, so nothing was sent.',
    action: 'Back to merchant',
    retryable: false,
  },
  INVOICE_NOT_FOUND: {
    heading: 'Invoice not found',
    body: "We couldn't find this invoice. Check the link or ask the merchant for a new one.",
    action: 'Back to merchant',
    retryable: false,
  },
  UNAUTHORIZED: {
    heading: 'This payment link is invalid',
    body: 'The link is missing its access code or has been changed. Open the link from the checkout page again.',
    action: 'Back to merchant',
    retryable: false,
  },
  NETWORK_ERROR: {
    heading: "Can't reach Ubay",
    body: 'Check your connection. Nothing was sent.',
    action: 'Try again',
    retryable: true,
  },
} as const satisfies Record<string, ErrorCopy>;

export function invoiceStatusLabel(state: InvoiceState): string {
  return INVOICE_STATUS_COPY[state].label;
}

export function attemptStatusLabel(state: AttemptState): string {
  return ATTEMPT_STATUS_COPY[state].label;
}

/**
 * "Confirming 2/5" (PRODUCT_DESIGN.md §6 M1/M2); plain "Confirming" when progress is unknown.
 * Only meaningful while the invoice is CONFIRMING. N always comes from the API.
 */
export function confirmingLabel(current: number | null | undefined, required: number | null | undefined): string {
  const base = INVOICE_STATUS_COPY.CONFIRMING.label;
  return current != null && required != null ? `${base} ${Math.min(current, required)}/${required}` : base;
}

/** Words that may only appear for invoice state PAID. */
export const PAID_ONLY_WORDING = /paid|complete|success/i;
