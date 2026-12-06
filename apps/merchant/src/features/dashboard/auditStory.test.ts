import { describe, expect, it } from 'vitest';
import { MerchantInvoiceDetailSchema } from '@ubay/shared';
import { paidDetail } from '../../test/fixtures/build';
import { buildStory } from './auditStory';

describe('buildStory', () => {
  it('explains a review caused by a direct (address-scan) transfer instead of saying nobody paid', () => {
    const base = paidDetail();
    const scan = { ...base.transfers[1]!, classification: 'UNDERPAID' as const, amount: '9900000' };
    const d = MerchantInvoiceDetailSchema.parse({
      ...base,
      invoice: { ...base.invoice, state: 'NEEDS_REVIEW', reviewReason: 'UNDERPAID', attempt: null, fulfillment: null, paidTxHash: null },
      summary: { ...base.summary, state: 'NEEDS_REVIEW', reviewReason: 'UNDERPAID', attempts: 0, exceptions: ['UNDERPAID'], fulfilled: false },
      attempts: [],
      transfers: [scan],
      fulfillment: null,
      audit: [base.audit[0]],
    });
    const [signed, gas, released] = buildStory(d);
    expect(signed!.text).toMatch(/No payment was signed in Ubay Wallet checkout\. The sender 0x.+ sent a transfer directly/);
    expect(gas!.text).toMatch(/Ubay did not sponsor anything/);
    expect(released!.heading).toBe('Why the order was not released');
  });

  it('keeps the checkout story when a signed attempt exists (extra direct payment after PAID)', () => {
    const [signed, gas] = buildStory(paidDetail());
    expect(signed!.text).toMatch(/signed the payment in Ubay Wallet/);
    expect(gas!.text).toMatch(/Ubay's paymaster sponsored the gas/);
  });
});
