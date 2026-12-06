import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router';
import type { Invoice } from '@ubay/shared';
import { renderUi } from '../../test/renderWithProviders';
import { invoice, INV_ID } from '../../test/fixtures/build';
import { saveCheckoutLink } from '../../api/checkoutLinks';
import { CheckoutPage } from './CheckoutPage';

function stubInvoice(inv: Invoice) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(inv), { status: 200, headers: { 'content-type': 'application/json' } })));
}

function renderCheckout() {
  return renderUi(<Routes><Route path="/checkout/:invoiceId" element={<CheckoutPage />} /></Routes>, `/checkout/${INV_ID}`);
}

afterEach(() => vi.unstubAllGlobals());

describe('checkout page', () => {
  it('AWAITING_PAYMENT: amount, network, countdown, QR + deep link, live status', async () => {
    const url = `http://localhost:5173/pay/${INV_ID}#ct_abcdefghijklmnop`;
    saveCheckoutLink(INV_ID, url);
    stubInvoice(invoice('AWAITING_PAYMENT'));
    renderCheckout();
    expect(await screen.findByText(/Fictional item: “Dream Town Lantern”/)).toBeInTheDocument();
    expect(screen.getByText('10.00')).toBeInTheDocument();
    expect(screen.getByText('Base Sepolia (84532)')).toBeInTheDocument();
    expect(screen.getByText(/Expires in/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open in Ubay Wallet' })).toHaveAttribute('href', url);
    expect(screen.getByTitle(`QR code to pay invoice ${INV_ID} in Ubay Wallet`)).toBeInTheDocument();
    expect(screen.getByText('Awaiting payment')).toBeInTheDocument();
    expect(screen.queryByText(/unlocked/i)).toBeNull();
  });

  it('PAID: unlocked item + unlock code, QR hidden', async () => {
    stubInvoice(invoice('PAID'));
    renderCheckout();
    expect(await screen.findByText(/Paid – Dream Town Lantern unlocked/)).toBeInTheDocument();
    expect(screen.getByText('DT-7Q2F')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Open in Ubay Wallet' })).toBeNull();
  });

  it('EXPIRED: offers a new order, never paid', async () => {
    stubInvoice(invoice('EXPIRED'));
    renderCheckout();
    expect(await screen.findByText('Expired – create a new order')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Start a new order' })).toHaveAttribute('href', '/shop');
    expect(screen.queryByText(/paid/i)).toBeNull();
  });
});
