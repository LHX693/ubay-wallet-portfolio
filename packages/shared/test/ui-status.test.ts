import { describe, expect, it } from 'vitest';
import {
  API_ERROR_COPY,
  ATTEMPT_AUDIT_COPY,
  ATTEMPT_ERROR_COPY,
  NOTHING_MOVED,
  SPONSOR_FALLBACK_COPY,
  isSponsorDenyCode,
  ATTEMPT_STATUS_COPY,
  AttemptState,
  INVOICE_STATUS_COPY,
  InvoiceState,
  PAID_ONLY_WORDING,
  REVIEW_REASON_COPY,
  SPONSOR_ERROR_COPY,
  SponsorDenyCode,
  TRANSFER_CLASSIFICATION_COPY,
  confirmingLabel,
  invoiceStatusLabel,
} from '../src/index.js';

describe('status copy', () => {
  it('labels PAID as "Paid" and CONFIRMING as "Confirming"', () => {
    expect(invoiceStatusLabel('PAID')).toBe('Paid');
    expect(invoiceStatusLabel('CONFIRMING')).toBe('Confirming');
    expect(confirmingLabel(1, 5)).toBe('Confirming 1/5');
    expect(confirmingLabel(9, 5)).toBe('Confirming 5/5');
    expect(confirmingLabel(null, 5)).toBe('Confirming');
  });

  it('has a label for every invoice and attempt state', () => {
    for (const s of InvoiceState) expect(INVOICE_STATUS_COPY[s].label.length).toBeGreaterThan(0);
    for (const s of AttemptState) expect(ATTEMPT_STATUS_COPY[s].label.length).toBeGreaterThan(0);
    for (const c of SponsorDenyCode) expect(SPONSOR_ERROR_COPY[c].heading.length).toBeGreaterThan(0);
  });

  it('ONLY invoice state PAID is ever labelled as paid/complete/success', () => {
    const offenders: string[] = [];
    for (const s of InvoiceState) {
      if (s === 'PAID') continue;
      const { label } = INVOICE_STATUS_COPY[s];
      if (PAID_ONLY_WORDING.test(label)) offenders.push(`invoice ${s}: ${label}`);
    }
    for (const s of AttemptState) {
      for (const [table, copy] of [['attempt', ATTEMPT_STATUS_COPY], ['audit', ATTEMPT_AUDIT_COPY]] as const) {
        const { label } = copy[s];
        if (PAID_ONLY_WORDING.test(label)) offenders.push(`${table} ${s}: ${label}`);
      }
    }
    const others: Array<[string, string]> = [
      ...Object.entries(REVIEW_REASON_COPY),
      ...Object.entries(TRANSFER_CLASSIFICATION_COPY),
      ...Object.entries(SPONSOR_ERROR_COPY).flatMap(([k, v]) => [[k, v.heading], [k, v.body]] as Array<[string, string]>),
      ...[...Object.entries(API_ERROR_COPY), ...Object.entries(SPONSOR_FALLBACK_COPY)].flatMap(
        ([k, v]) => [[k, v.heading], [k, v.body]] as Array<[string, string]>,
      ),
      ...Object.entries(ATTEMPT_ERROR_COPY).flatMap(([k, v]) => [[k, v.heading], [k, v.body]] as Array<[string, string]>),
      ['confirming', confirmingLabel(5, 5)],
    ];
    for (const [k, text] of others) if (PAID_ONLY_WORDING.test(text)) offenders.push(`${k}: ${text}`);
    expect(offenders).toEqual([]);
    expect(PAID_ONLY_WORDING.test(INVOICE_STATUS_COPY.PAID.label)).toBe(true);
  });

  it('INCLUDED_SUCCESS (not yet confirmed) reads as Confirming, not success', () => {
    expect(ATTEMPT_STATUS_COPY.INCLUDED_SUCCESS.label).toBe('Confirming');
    expect(ATTEMPT_STATUS_COPY.INCLUDED_SUCCESS.tone).not.toBe('success');
  });

  it('only PAID uses the success tone, the paid badge and the ✓ icon', () => {
    for (const s of InvoiceState) {
      if (s === 'PAID') continue;
      expect(INVOICE_STATUS_COPY[s].tone).not.toBe('success');
      expect(INVOICE_STATUS_COPY[s].badge).not.toBe('paid');
      expect(INVOICE_STATUS_COPY[s].icon).not.toBe('✓');
    }
    for (const s of AttemptState) {
      for (const copy of [ATTEMPT_STATUS_COPY, ATTEMPT_AUDIT_COPY]) {
        expect(copy[s].tone).not.toBe('success');
        expect(copy[s].badge).not.toBe('paid');
        expect(copy[s].icon).not.toBe('✓');
      }
    }
  });

  it('every sponsorship denial says nothing was sent (except the in-flight resume)', () => {
    for (const c of SponsorDenyCode) {
      if (c === 'SPONSOR_ATTEMPT_IN_FLIGHT') continue;
      expect(SPONSOR_ERROR_COPY[c].body).toContain(NOTHING_MOVED);
    }
    expect(isSponsorDenyCode('SPONSOR_CAP_EXCEEDED')).toBe(true);
    expect(isSponsorDenyCode('SPONSORSHIP_REJECTED')).toBe(false);
  });

  it('offers Try again only for SPONSOR_UNAVAILABLE among sponsor errors', () => {
    const retry = SponsorDenyCode.filter((c) => SPONSOR_ERROR_COPY[c].action === 'Try again');
    expect(retry).toEqual(['SPONSOR_UNAVAILABLE']);
  });
});
