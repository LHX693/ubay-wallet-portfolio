import { render, screen } from '@testing-library/react';
import { InvoiceState, PAID_ONLY_WORDING } from '@ubay/shared';
import { checkoutView, StatusPanel } from './StatusPanel';
import { FulfillmentBadge, isUnlocked } from '../dashboard/FulfillmentBadge';

const op = { state: 'INCLUDED_SUCCESS', userOpHash: `0x${'a'.repeat(64)}` };

describe('only PAID shows fulfillment unlocked', () => {
  it.each(InvoiceState.filter((s) => s !== 'PAID'))('checkout %s never shows unlocked or paid wording', (state) => {
    render(<StatusPanel state={state} attempt={op} confirmations={{ current: 5, required: 5 }} itemName="Dream Town Lantern" unlockCode="DT-XXXX" />);
    expect(screen.queryByTestId('fulfillment-unlocked')).toBeNull();
    expect(screen.queryByText(/unlocked/i)).toBeNull();
    expect(screen.queryByText('DT-XXXX')).toBeNull();
    const v = checkoutView({ state, attempt: op, confirmations: { current: 5, required: 5 }, itemName: 'x' });
    expect(PAID_ONLY_WORDING.test(`${v.title} ${v.body}`)).toBe(false);
  });

  it('checkout PAID shows the unlocked item and unlock code', () => {
    render(<StatusPanel state="PAID" itemName="Dream Town Lantern" unlockCode="DT-7Q2F" />);
    expect(screen.getByText(/Paid – Dream Town Lantern unlocked/)).toBeInTheDocument();
    expect(screen.getByTestId('fulfillment-unlocked')).toHaveTextContent('Fictional item unlocked');
    expect(screen.getByText('DT-7Q2F')).toBeInTheDocument();
  });

  it('CONFIRMING shows x/N from the API and the userOpHash, not Paid', () => {
    render(<StatusPanel state="CONFIRMING" attempt={op} confirmations={{ current: 2, required: 5 }} itemName="Lantern" />);
    expect(screen.getByText('Confirming 2/5')).toBeInTheDocument();
    expect(screen.getByLabelText(/User operation hash/)).toBeInTheDocument();
  });

  it('status text sits in a polite live region', () => {
    const { container } = render(<StatusPanel state="AWAITING_PAYMENT" itemName="Lantern" />);
    expect(container.querySelector('[aria-live="polite"]')).toHaveTextContent('Awaiting payment');
  });

  it('dashboard fulfillment badge: only PAID + fulfilled is unlocked', () => {
    for (const s of InvoiceState) {
      expect(isUnlocked(s, true)).toBe(s === 'PAID');
      expect(isUnlocked(s, false)).toBe(false);
    }
    const { rerender } = render(<FulfillmentBadge state="NEEDS_REVIEW" fulfilled />);
    expect(screen.queryByText('Fictional item unlocked')).toBeNull();
    rerender(<FulfillmentBadge state="PAID" fulfilled />);
    expect(screen.getByText('Fictional item unlocked')).toBeInTheDocument();
  });
});
