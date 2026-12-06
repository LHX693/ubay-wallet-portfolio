import { render, screen } from '@testing-library/react';
import { InvoiceState, PAID_ONLY_WORDING } from '@ubay/shared';
import { StateBadge, stateBadge } from './StateBadge';

describe('state badge mapping', () => {
  it.each([
    ['AWAITING_PAYMENT', 'Awaiting payment', 'awaiting'],
    ['CONFIRMING', 'Confirming', 'confirming'],
    ['PAID', 'Paid', 'paid'],
    ['NEEDS_REVIEW', 'Needs review', 'review'],
    ['EXPIRED', 'Expired', 'expired'],
  ] as const)('%s -> "%s" (%s)', (state, label, modifier) => {
    expect(stateBadge(state)).toEqual({ label, modifier });
    render(<StateBadge state={state} />);
    const el = screen.getByText(label);
    expect(el).toHaveClass('ubay-badge', `ubay-badge--${modifier}`);
    expect(el).toHaveAttribute('title', state);
  });

  it('only PAID uses paid/complete/success wording', () => {
    for (const s of InvoiceState) {
      expect(PAID_ONLY_WORDING.test(stateBadge(s).label)).toBe(s === 'PAID');
    }
  });
});
