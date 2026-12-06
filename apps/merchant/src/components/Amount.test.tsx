import { render, screen } from '@testing-library/react';
import { formatAmount, formatSignedDifference } from '../api/format';
import { Amount, Difference } from './Amount';

describe('difference formatting', () => {
  it('formats signed differences with BigInt', () => {
    expect(formatSignedDifference('-100000')).toEqual({ text: '-0.10', display: '\u22120.10', tone: 'under' });
    expect(formatSignedDifference('100000')).toEqual({ text: '+0.10', display: '+0.10', tone: 'over' });
    expect(formatSignedDifference('0')).toEqual({ text: '0.00', display: '0.00', tone: 'zero' });
    expect(formatSignedDifference(-1n).text).toBe('-0.000001');
    // larger than Number.MAX_SAFE_INTEGER stays exact
    expect(formatSignedDifference('9007199254740993000001').text).toBe('+9007199254740993.000001');
  });

  it('renders the Difference component with sign, tone and an accessible label', () => {
    const { rerender } = render(<Difference value="-100000" />);
    let el = screen.getByText('\u22120.10');
    expect(el.closest('.diff')).toHaveClass('diff--under');
    expect(el.closest('.diff')).toHaveAttribute('aria-label', '-0.10 (underpaid)');
    rerender(<Difference value="100000" />);
    el = screen.getByText('+0.10');
    expect(el.closest('.diff')).toHaveClass('diff--over');
    rerender(<Difference value={null} />);
    expect(screen.getByText('—')).toBeInTheDocument();
  });

  it('formats amounts with 2+ decimals and no rounding', () => {
    expect(formatAmount('10000000')).toBe('10.00');
    expect(formatAmount('9900000')).toBe('9.90');
    expect(formatAmount('10000001')).toBe('10.000001');
    render(<Amount value="10000000" />);
    expect(screen.getByText('10.00')).toBeInTheDocument();
    expect(screen.getByText('DEMOUSD')).toBeInTheDocument();
  });
});
