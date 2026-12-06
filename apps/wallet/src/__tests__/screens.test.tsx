import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { PAID_ONLY_WORDING, SponsorDenyCode, type Invoice } from '@ubay/shared';
import { StatusScreen } from '../features/pay/StatusScreen';
import { takeCheckoutToken } from '../features/pay/PayRoute';
import { sponsorErrorCopy } from '../features/pay/errorCopy';
import type { PayView } from '../features/pay/paymentView';
import { cfg, RECEIVING, TOKEN } from './fixtures';

const invoice = {
  id: 'inv_01JE0000000000000000000000',
  externalRef: null,
  description: null,
  merchant: { id: 'm', name: 'Demo Shop' },
  state: 'CONFIRMING',
  stateVersion: 1,
  reviewReason: null,
  chainId: 31337,
  token: { address: TOKEN, symbol: 'DEMOUSD', decimals: 6 },
  amount: '10000000',
  buyerAddress: '0x0000000000000000000000000000000000000001',
  receivingAddress: RECEIVING,
  createdAt: 0,
  expiresAt: 2_000_000_000,
  graceSeconds: 120,
  serverNow: 1,
  attempt: null,
  confirmations: { current: 1, required: 3 },
  paidTxHash: null,
  fulfillment: null,
} as unknown as Invoice;

const views: Exclude<PayView, 'review'>[] = [
  'preparing', 'submitted', 'confirming', 'checking', 'receipt', 'needs_review', 'expired',
  'failed_reverted', 'failed_dropped', 'sponsor_error',
];

function renderView(view: Exclude<PayView, 'review'>, code: string | null = null, canTryAgain = true) {
  return render(
    <StatusScreen
      view={view}
      invoice={invoice}
      status={{ id: invoice.id, state: 'CONFIRMING', stateVersion: 1, reviewReason: null, attempt: null, confirmations: { current: 1, required: 3 }, fulfilled: false, expiresAt: 2_000_000_000, serverNow: 1 }}
      userOpHash={`0x${'a'.repeat(64)}`}
      config={cfg}
      signerAddress="0x0000000000000000000000000000000000000002"
      newBalance={90_000_000n}
      sponsorErrorCode={code}
      canTryAgain={canTryAgain}
      busy={false}
      onTryAgain={vi.fn()}
      onBackToMerchant={vi.fn()}
      onBackToWallet={vi.fn()}
    />,
  );
}

describe('StatusScreen', () => {
  it('only the receipt (PAID) renders Paid/Complete/Success wording', () => {
    for (const v of views) {
      const { container, unmount } = renderView(v);
      const text = container.textContent ?? '';
      if (v === 'receipt') expect(text).toMatch(/Paid/);
      else expect(text, v).not.toMatch(PAID_ONLY_WORDING);
      unmount();
    }
  });

  it('confirming shows x/N from the API', () => {
    const { getByRole } = renderView('confirming');
    expect(getByRole('heading')).toHaveTextContent('Confirming payment… 1/3');
  });

  it('every sponsorship code has its own message, never a pay-gas-yourself option', () => {
    for (const code of SponsorDenyCode) {
      const c = sponsorErrorCopy(code);
      expect(c.code).toBe(code);
      expect(c.body.length).toBeGreaterThan(10);
      const { container, queryByRole, unmount } = renderView('sponsor_error', code, true);
      expect(container.textContent).toContain(code);
      expect(container.textContent).not.toMatch(/pay (the )?gas yourself|use your (own )?ETH/i);
      const retry = queryByRole('button', { name: 'Try again' });
      if (code === 'SPONSOR_UNAVAILABLE') expect(retry).not.toBeNull();
      else expect(retry).toBeNull();
      unmount();
    }
  });
});

describe('checkout link', () => {
  it('reads the token from the fragment, stores it and strips it from the URL', () => {
    const id = 'inv_01JE0000000000000000000000';
    window.history.replaceState(null, '', `/pay/${id}#ct_abcdefghijklmnop`);
    expect(takeCheckoutToken(id, window.location.hash)).toBe('ct_abcdefghijklmnop');
    expect(window.location.hash).toBe('');
    expect(takeCheckoutToken(id, '')).toBe('ct_abcdefghijklmnop'); // reload: from sessionStorage
    expect(takeCheckoutToken('inv_other', '#bad token!')).toBeNull();
  });
});
