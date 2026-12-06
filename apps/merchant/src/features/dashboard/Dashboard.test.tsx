import { screen, within } from '@testing-library/react';
import { renderUi } from '../../test/renderWithProviders';
import { list, paidDetail } from '../../test/fixtures/build';
import { InvoiceTable } from './InvoiceTable';
import { InvoiceDetail } from './InvoiceDetailPage';

describe('merchant dashboard', () => {
  it('renders rows with state badge, signed difference, exceptions and fulfillment', () => {
    renderUi(<InvoiceTable rows={list().items} />);
    const rows = screen.getAllByRole('row').slice(1);
    expect(rows).toHaveLength(5);
    const [paid, under, over, confirming, expired] = rows as [HTMLElement, HTMLElement, HTMLElement, HTMLElement, HTMLElement];
    expect(within(paid).getByText('Paid')).toBeInTheDocument();
    expect(within(paid).getByText('Fictional item unlocked')).toBeInTheDocument();
    expect(within(paid).getByRole('link', { name: /Tx/ })).toHaveAttribute('href', expect.stringContaining('sepolia.basescan.org/tx/'));
    expect(within(under).getByText('\u22120.10')).toBeInTheDocument();
    expect(within(under).getByText('Underpayment')).toBeInTheDocument();
    expect(within(under).queryByText('Fictional item unlocked')).toBeNull();
    expect(within(over).getByText('+0.10')).toBeInTheDocument();
    expect(within(confirming).getByText('Confirming')).toBeInTheDocument();
    expect(within(expired).getByText('Expired')).toBeInTheDocument();
  });

  it('renders the detail story, attempts, transfers incl. flagged extra payment, and one fulfillment', () => {
    renderUi(<InvoiceDetail data={paidDetail()} />);
    expect(screen.getByText('Who signed')).toBeInTheDocument();
    expect(screen.getByText(/Ubay's paymaster sponsored the gas/)).toBeInTheDocument();
    expect(screen.getByText(/which equals the expected 10.00 DEMOUSD/)).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: /Verified transfers/ })).getByText('Extra payment (flagged)')).toBeInTheDocument();
    expect(screen.getByText('Exact amount')).toBeInTheDocument();
    expect(screen.getAllByText('Fictional item unlocked')).toHaveLength(1);
    expect(screen.getByText('DT-7Q2F')).toBeInTheDocument();
    expect(screen.getByText(/Reconciliation worker/)).toBeInTheDocument();
    const why = screen.getByRole('region', { name: 'Why released' });
    expect(within(why).getByText(/Amount 10.00 = 10.00/)).toBeInTheDocument();
    expect(within(why).getByText(/5\/5 confirmations/)).toBeInTheDocument();
    expect(why.querySelectorAll('[data-ok="false"]')).toHaveLength(0);
    const links = screen.getAllByRole('link', { name: /Explorer/ });
    expect(links.every((l) => l.getAttribute('href')?.startsWith('https://sepolia.basescan.org/'))).toBe(true);
  });
});
