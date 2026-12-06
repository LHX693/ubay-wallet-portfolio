/**
 * Happy path against a RUNNING packages/mock-api (no chain): opens /pay/<id>#<token>, taps Sign & Pay
 * and waits for the API to report PAID. Skipped unless WALLET_MOCK_API_URL is set, e.g.
 *   WALLET_MOCK_API_URL=http://127.0.0.1:8787 pnpm --filter @ubay/wallet test
 */
import { describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toSimpleSmartAccount } from 'permissionless/accounts';
import type { PrivateKeyAccount } from 'viem/accounts';
import { App } from '../App';
import { WalletProvider } from '../wallet/WalletProvider';
import { buildConfig, type WalletConfig } from '../config/chain';
import { makePublicClient, mockAccountAddress, type BuyerAccount } from '../account/smartAccount';
import { getTestSigner } from '../signer/testSigner';

const API = process.env.WALLET_MOCK_API_URL;

async function offlineLoader(cfg: WalletConfig, owner: PrivateKeyAccount): Promise<BuyerAccount> {
  const publicClient = makePublicClient(cfg);
  const address = mockAccountAddress(cfg, owner.address);
  const account = await toSimpleSmartAccount({
    client: publicClient,
    owner,
    entryPoint: cfg.entryPoint,
    factoryAddress: cfg.simpleAccountFactory,
    nonceKey: 0n,
    address,
  });
  return { account, address, owner: owner.address, addressSource: 'mock', publicClient };
}

async function openPayLink(scenario: string) {
  const cfg = buildConfig({ env: { VITE_CHAIN: 'local', VITE_API_URL: API, VITE_RPC_URL: 'http://127.0.0.1:1' }, simState: null });
  const signer = getTestSigner();
  const buyer = mockAccountAddress(cfg, signer.account.address);
  const res = await fetch(`${API}/invoices`, {
    method: 'POST',
    headers: {
      authorization: 'Bearer demo_merchant_key',
      'content-type': 'application/json',
      'idempotency-key': crypto.randomUUID(),
      'x-mock-scenario': scenario,
    },
    body: JSON.stringify({ externalRef: `wallet-${scenario}-${Date.now()}`, amount: '10000000', buyerAddress: buyer, ttlSeconds: 900 }),
  });
  const inv = (await res.json()) as { checkoutUrl: string };
  const url = new URL(inv.checkoutUrl);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <WalletProvider config={cfg} loadAccount={offlineLoader}>
        <MemoryRouter initialEntries={[`${url.pathname}${url.hash}`]}>
          <App />
        </MemoryRouter>
      </WalletProvider>
    </QueryClientProvider>,
  );
  const pay = await screen.findByRole('button', { name: 'Sign & Pay' }, { timeout: 10_000 });
  await waitFor(() => expect(pay).toBeEnabled(), { timeout: 10_000 });
  return pay;
}

describe.skipIf(!API)('pay flow against mock API', () => {
  it('sponsor_denied: shows the code-specific message, no Try again, nothing submitted', async () => {
    await userEvent.click(await openPayLink('sponsor_denied'));
    await screen.findByText(/Code: SPONSOR_DENIED_CALLDATA/, undefined, { timeout: 10_000 });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Payment not sponsored');
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Back to merchant' })).toBeInTheDocument();
  }, 30_000);

  it('sponsor_unavailable: Try again returns to review, then a fresh tap reaches PAID', async () => {
    await userEvent.click(await openPayLink('sponsor_unavailable'));
    const retry = await screen.findByRole('button', { name: 'Try again' }, { timeout: 10_000 });
    expect(screen.getByText(/Code: SPONSOR_UNAVAILABLE/)).toBeInTheDocument();
    await userEvent.click(retry);
    const pay = await screen.findByRole('button', { name: 'Sign & Pay' });
    await userEvent.click(pay);
    await screen.findByRole('heading', { name: 'Paid' }, { timeout: 45_000 });
  }, 60_000);

  it('reaches PAID via Confirming, never showing Paid early', async () => {
    const cfg = buildConfig({ env: { VITE_CHAIN: 'local', VITE_API_URL: API, VITE_RPC_URL: 'http://127.0.0.1:1' }, simState: null });
    const signer = getTestSigner();
    const buyer = mockAccountAddress(cfg, signer.account.address);

    const res = await fetch(`${API}/invoices`, {
      method: 'POST',
      headers: {
        authorization: 'Bearer demo_merchant_key',
        'content-type': 'application/json',
        'idempotency-key': crypto.randomUUID(),
        'x-mock-scenario': 'happy',
      },
      body: JSON.stringify({ externalRef: `wallet-test-${Date.now()}`, amount: '10000000', buyerAddress: buyer, ttlSeconds: 900 }),
    });
    expect(res.status).toBe(201);
    const inv = (await res.json()) as { id: string; checkoutUrl: string; checkoutToken: string };
    const url = new URL(inv.checkoutUrl);
    expect(url.pathname).toBe(`/pay/${inv.id}`);
    expect(url.hash).toBe(`#${inv.checkoutToken}`);

    const seen: string[] = [];
    render(
      <QueryClientProvider client={new QueryClient()}>
        <WalletProvider config={cfg} loadAccount={offlineLoader}>
          <MemoryRouter initialEntries={[`${url.pathname}${url.hash}`]}>
            <App />
          </MemoryRouter>
        </WalletProvider>
      </QueryClientProvider>,
    );

    const pay = await screen.findByRole('button', { name: 'Sign & Pay' }, { timeout: 10_000 });
    expect(screen.getByTestId('decoded-call')).toHaveTextContent('You are sending 10.00 DEMOUSD to Demo Shop');
    await waitFor(() => expect(pay).toBeEnabled(), { timeout: 10_000 });
    await userEvent.click(pay);

    const live = screen.getByTestId('pay-live');
    await waitFor(
      () => {
        const t = live.textContent ?? '';
        if (!seen.includes(t)) seen.push(t);
        expect(t).toBe('Paid');
      },
      { timeout: 45_000, interval: 200 },
    );
    const firstPaid = seen.indexOf('Paid');
    expect(seen.slice(0, firstPaid).some((t) => /Confirming|Submitted/.test(t))).toBe(true);
    expect(seen.slice(0, firstPaid).join('|')).not.toMatch(/paid/i);
    const card = screen.getByRole('heading', { name: 'Paid' }).closest('article')!;
    expect(within(card).getByText(/Ubay \(sponsor\)/)).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Back to wallet' })).toBeInTheDocument();
  }, 60_000);
});
