import { describe, expect, it } from 'vitest';
import { AttemptState, InvoiceState, PAID_ONLY_WORDING, INVOICE_STATUS_COPY, ATTEMPT_STATUS_COPY } from '@ubay/shared';
import { confirmingText, derivePayView, resumeAction, VIEW_COPY } from '../features/pay/paymentView';

const attemptStates = [null, ...AttemptState] as const;

describe('state → UI mapping', () => {
  it('only invoice state PAID maps to the receipt view', () => {
    for (const inv of InvoiceState) {
      for (const att of attemptStates) {
        for (const busy of [false, true]) {
          for (const sponsorErrorCode of [null, 'SPONSOR_UNAVAILABLE', 'SPONSOR_DENIED_CALLDATA']) {
            const { view } = derivePayView({ invoiceState: inv, attemptState: att, busy, sponsorErrorCode });
            if (inv === 'PAID') expect(view).toBe('receipt');
            else expect(view, `${inv}+${att}`).not.toBe('receipt');
          }
        }
      }
    }
  });

  it('no view other than the receipt uses Paid/Complete/Success wording', () => {
    for (const [view, copy] of Object.entries(VIEW_COPY)) {
      if (view === 'receipt') expect(copy.heading).toMatch(/paid/i);
      else expect(copy.heading, view).not.toMatch(PAID_ONLY_WORDING);
    }
    expect(confirmingText(2, 5)).not.toMatch(PAID_ONLY_WORDING);
    for (const s of InvoiceState) {
      if (s !== 'PAID') expect(INVOICE_STATUS_COPY[s].label).not.toMatch(PAID_ONLY_WORDING);
    }
    for (const s of AttemptState) expect(ATTEMPT_STATUS_COPY[s].label).not.toMatch(PAID_ONLY_WORDING);
  });

  it('INCLUDED_SUCCESS while CONFIRMING shows confirming, not paid', () => {
    expect(derivePayView({ invoiceState: 'CONFIRMING', attemptState: 'INCLUDED_SUCCESS' }).view).toBe('confirming');
    expect(confirmingText(1, 3)).toBe('Confirming payment… 1/3');
    expect(confirmingText(9, 3)).toBe('Confirming payment… 3/3');
  });

  it('maps the section 03 §3 table', () => {
    const v = (i: (typeof InvoiceState)[number], a: (typeof attemptStates)[number], extra = {}) =>
      derivePayView({ invoiceState: i, attemptState: a, ...extra });
    expect(v('AWAITING_PAYMENT', null)).toMatchObject({ view: 'review', canSign: true });
    expect(v('AWAITING_PAYMENT', 'CREATED', { busy: true })).toMatchObject({ view: 'preparing', canSign: false });
    expect(v('AWAITING_PAYMENT', 'SIGNED').view).toBe('preparing');
    expect(v('CONFIRMING', 'SUBMITTED').view).toBe('submitted');
    expect(v('CONFIRMING', 'UNKNOWN')).toMatchObject({ view: 'checking', canTryAgain: false, attemptUnresolved: true });
    expect(v('NEEDS_REVIEW', 'INCLUDED_SUCCESS').view).toBe('needs_review');
    expect(v('EXPIRED', null).view).toBe('expired');
    expect(v('AWAITING_PAYMENT', 'INCLUDED_REVERTED')).toMatchObject({ view: 'failed_reverted', canTryAgain: true });
    expect(v('AWAITING_PAYMENT', 'DROPPED')).toMatchObject({ view: 'failed_dropped', canTryAgain: true });
  });

  it('Try again only per section 03 §4', () => {
    for (const inv of InvoiceState) {
      for (const att of attemptStates) {
        for (const code of [null, 'SPONSOR_UNAVAILABLE', 'SPONSOR_DENIED_CALLDATA', 'SPONSOR_CAP_EXCEEDED']) {
          for (const expiredLocally of [false, true]) {
            const r = derivePayView({ invoiceState: inv, attemptState: att, sponsorErrorCode: code, expiredLocally });
            const allowed =
              inv === 'AWAITING_PAYMENT' &&
              !expiredLocally &&
              (att === 'INCLUDED_REVERTED' || att === 'DROPPED' || (att === 'CREATED' && code === 'SPONSOR_UNAVAILABLE'));
            expect(r.canTryAgain, `${inv}+${att}+${code}+${expiredLocally}`).toBe(allowed);
          }
        }
      }
    }
  });

  it('denied sponsorship is never retryable; unavailable is', () => {
    expect(derivePayView({ invoiceState: 'AWAITING_PAYMENT', attemptState: 'REJECTED_SPONSORSHIP', sponsorErrorCode: 'SPONSOR_DENIED_CALLDATA' }))
      .toMatchObject({ view: 'sponsor_error', canTryAgain: false });
    expect(derivePayView({ invoiceState: 'AWAITING_PAYMENT', attemptState: 'CREATED', sponsorErrorCode: 'SPONSOR_UNAVAILABLE' }))
      .toMatchObject({ view: 'sponsor_error', canTryAgain: true });
  });

  it('pay button is never enabled while an attempt is unresolved', () => {
    for (const inv of InvoiceState) {
      for (const att of ['SIGNED', 'SUBMITTED', 'UNKNOWN', 'INCLUDED_SUCCESS'] as const) {
        const r = derivePayView({ invoiceState: inv, attemptState: att });
        expect(r.canSign).toBe(false);
        expect(r.canTryAgain).toBe(false);
        expect(r.attemptUnresolved).toBe(true);
      }
    }
  });
});

describe('resume on reload', () => {
  it('routes by attempt state and never signs automatically', () => {
    expect(resumeAction('AWAITING_PAYMENT', null)).toBe('review');
    expect(resumeAction('AWAITING_PAYMENT', 'CREATED')).toBe('review'); // fresh tap required
    expect(resumeAction('AWAITING_PAYMENT', 'SIGNED')).toBe('submit'); // same signed op
    expect(resumeAction('CONFIRMING', 'SUBMITTED')).toBe('poll');
    expect(resumeAction('CONFIRMING', 'UNKNOWN')).toBe('poll');
    expect(resumeAction('CONFIRMING', 'INCLUDED_SUCCESS')).toBe('poll');
    expect(resumeAction('PAID', 'INCLUDED_SUCCESS')).toBe('none');
    expect(resumeAction('AWAITING_PAYMENT', 'DROPPED')).toBe('none');
    for (const inv of InvoiceState) for (const a of attemptStates) expect(resumeAction(inv, a)).not.toBe('sign');
  });
});
