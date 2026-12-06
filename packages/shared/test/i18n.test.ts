import { describe, expect, it } from 'vitest';
import { translate } from '../src/i18n.js';
import { API_ERROR_COPY, ATTEMPT_ERROR_COPY, ATTEMPT_AUDIT_COPY, ATTEMPT_STATUS_COPY,
  INVOICE_STATUS_COPY, SPONSOR_ERROR_COPY, SPONSOR_FALLBACK_COPY, TRANSFER_CLASSIFICATION_COPY } from '../src/ui-status.js';

describe('Traditional Chinese language pack', () => {
  it('covers every shared status, classification and payment error', () => {
    const labels = [INVOICE_STATUS_COPY, ATTEMPT_STATUS_COPY, ATTEMPT_AUDIT_COPY]
      .flatMap((map) => Object.values(map).map((copy) => copy.label));
    const errors = [API_ERROR_COPY, ATTEMPT_ERROR_COPY, SPONSOR_ERROR_COPY, SPONSOR_FALLBACK_COPY]
      .flatMap((map) => Object.values(map).flatMap((copy) => [copy.heading, copy.body, copy.action]));
    for (const message of [...labels, ...errors, ...Object.values(TRANSFER_CLASSIFICATION_COPY)]) {
      expect(translate(message, undefined, 'zh-TW'), message).not.toBe(message);
      expect(translate(message, undefined, 'en')).toBe(message);
    }
  });

  it('preserves values and replaces repeated parameters without interpreting their content', () => {
    const address = '0x1234567890abcdef';
    expect(translate('Send {p0} to {p1}', { p0: '10.00 DEMOUSD', p1: address }, 'zh-TW'))
      .toBe(`轉出 10.00 DEMOUSD 至 ${address}`);
    expect(translate('{x} / {x}', { x: '$&<script>{x}' }, 'en')).toBe('$&<script>{x} / $&<script>{x}');
    expect(translate(address, undefined, 'zh-TW')).toBe(address);
    expect(translate(123n, undefined, 'zh-TW')).toBe(123n);
    expect(translate('Custom merchant name', undefined, 'zh-TW')).toBe('Custom merchant name');
  });

  it('reserves the paid label for the PAID state and preserves spacing and ETH amounts', () => {
    for (const [state, copy] of Object.entries(INVOICE_STATUS_COPY)) {
      expect(translate(copy.label, undefined, 'zh-TW').includes('已付款')).toBe(state === 'PAID');
    }
    expect(translate(' Copy ', undefined, 'zh-TW')).toBe(' 複製 ');
    expect(translate('Sponsored by Ubay – you pay 0\u00a0ETH', undefined, 'zh-TW')).toContain('0 ETH');
  });
});
