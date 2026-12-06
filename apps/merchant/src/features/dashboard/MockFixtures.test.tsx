// Component tests against REAL responses captured from packages/mock-api by scripts/verify-mock.mjs.
import { screen, within } from '@testing-library/react';
import { MerchantInvoiceDetailSchema, MerchantInvoiceListResponseSchema } from '@ubay/shared';
import { renderUi } from '../../test/renderWithProviders';
import listJson from '../../test/fixtures/mock/merchant-invoices.json';
import happyJson from '../../test/fixtures/mock/detail-happy.json';
import underpaidJson from '../../test/fixtures/mock/detail-underpaid.json';
import secondJson from '../../test/fixtures/mock/detail-second_payment.json';
import { InvoiceTable } from './InvoiceTable';
import { InvoiceDetail } from './InvoiceDetailPage';

const list = MerchantInvoiceListResponseSchema.parse(listJson);
const happy = MerchantInvoiceDetailSchema.parse(happyJson);
const underpaid = MerchantInvoiceDetailSchema.parse(underpaidJson);
const second = MerchantInvoiceDetailSchema.parse(secondJson);

describe('dashboard renders real mock-api responses', () => {
  it('list: happy / underpaid / second_payment rows', () => {
    renderUi(<InvoiceTable rows={list.items} />);
    const rowFor = (id: string) => screen.getByRole('link', { name: `Invoice ${id}` }).closest('tr') as HTMLElement;

    const h = rowFor(happy.invoice.id);
    expect(within(h).getByText('Paid')).toBeInTheDocument();
    expect(within(h).getByText('Fictional item unlocked')).toBeInTheDocument();
    expect(within(h).getByText('0.00')).toBeInTheDocument();

    const u = rowFor(underpaid.invoice.id);
    expect(within(u).getByText('Needs review')).toBeInTheDocument();
    expect(within(u).getByText('−0.10')).toBeInTheDocument();
    expect(within(u).getByText('9.90')).toBeInTheDocument();
    expect(within(u).queryByText('Fictional item unlocked')).toBeNull();

    const s = rowFor(second.invoice.id);
    expect(within(s).getByText('Paid')).toBeInTheDocument();
    expect(within(s).getByText('Extra payment (flagged)')).toBeInTheDocument();
  });

  it('detail (underpaid): exception banner, no release, no unlock', () => {
    renderUi(<InvoiceDetail data={underpaid} />);
    expect(screen.getByText(/Exception: Underpaid – verified 9.90, expected 10.00 \(diff −0.10\)/)).toBeInTheDocument();
    expect(screen.getByText('Fulfillment: none – manual review required in P0.')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Why released' })).toBeNull();
    expect(screen.queryByText('Fictional item unlocked')).toBeNull();
  });

  it('detail (second_payment): one fulfillment, flagged extra, full story from audit', () => {
    renderUi(<InvoiceDetail data={second} />);
    expect(screen.getAllByText('Fictional item unlocked')).toHaveLength(1);
    const transfers = screen.getByRole('region', { name: /Verified transfers/ });
    expect(within(transfers).getByText('Extra payment (flagged)')).toBeInTheDocument();
    expect(within(transfers).getByText('Exact amount')).toBeInTheDocument();
    expect(screen.getByText(/The buyer's smart account .* signed the payment/)).toBeInTheDocument();
    expect(screen.getByText(/Ubay's paymaster sponsored the gas/)).toBeInTheDocument();
    expect(screen.getByText(/Buyer signed the payment in Ubay Wallet/)).toBeInTheDocument();
    expect(screen.getByText(/Extra payment flagged – fulfillment unchanged/)).toBeInTheDocument();
    const why = screen.getByRole('region', { name: 'Why released' });
    expect(why.querySelectorAll('[data-ok="false"]')).toHaveLength(0);
    expect(within(why).getByText('UserOperation succeeded')).toBeInTheDocument();
  });
});
