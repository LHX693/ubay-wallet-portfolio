import { describe, expect, it } from 'vitest';
import { UbayApiError, createUbayClient, type FetchLike } from '../src/index.js';
import { ADDR_BUYER, ATT, INV, attemptFixture, createdInvoiceFixture } from './fixtures.js';

interface Call {
  url: string;
  init: RequestInit | undefined;
}

function stubFetch(handler: (url: string, init?: RequestInit) => Response): { fetch: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    fetch: async (url, init) => {
      calls.push({ url, init });
      return handler(url, init);
    },
  };
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

function headersOf(c: Call): Record<string, string> {
  return (c.init?.headers ?? {}) as Record<string, string>;
}

describe('createUbayClient', () => {
  it('sends bearer auth + Idempotency-Key on POST and validates the response', async () => {
    const s = stubFetch(() => json(201, createdInvoiceFixture()));
    const c = createUbayClient({ baseUrl: 'http://api.test/', auth: 'demo_merchant_key', fetch: s.fetch, newIdempotencyKey: () => 'k-1' });
    const inv = await c.createInvoice({ amount: '10000000', buyerAddress: ADDR_BUYER });
    expect(inv.id).toBe(INV);
    expect(s.calls[0]?.url).toBe('http://api.test/invoices');
    expect(headersOf(s.calls[0]!)['authorization']).toBe('Bearer demo_merchant_key');
    expect(headersOf(s.calls[0]!)['idempotency-key']).toBe('k-1');
  });

  it('reuses a caller-supplied Idempotency-Key and never sends one on GET', async () => {
    const s = stubFetch((url) => (url.endsWith('/submit') ? json(202, { id: ATT, state: 'SUBMITTED', userOpHash: `0x${'11'.repeat(32)}`, bundlerAck: true }) : json(200, attemptFixture())));
    const c = createUbayClient({ baseUrl: 'http://api.test', auth: () => 'ct_x', fetch: s.fetch });
    await c.submitAttempt(ATT, { idempotencyKey: 'same' });
    await c.getAttempt(ATT);
    expect(headersOf(s.calls[0]!)['idempotency-key']).toBe('same');
    expect(headersOf(s.calls[1]!)['idempotency-key']).toBeUndefined();
    expect(s.calls[1]?.init?.method).toBe('GET');
  });

  it('reports resumed attempts', async () => {
    const s = stubFetch(() => json(200, attemptFixture({ state: 'SIGNED' }), { 'attempt-resumed': 'true' }));
    const c = createUbayClient({ baseUrl: 'http://api.test', fetch: s.fetch });
    const r = await c.startAttempt(INV, { sender: ADDR_BUYER, chainId: 84532 });
    expect(r.resumed).toBe(true);
    expect(r.attempt.state).toBe('SIGNED');
  });

  it('turns the error envelope into UbayApiError', async () => {
    const s = stubFetch(() => json(410, { error: { code: 'INVOICE_EXPIRED', message: 'expired', details: { expiresAt: 1 } } }));
    const c = createUbayClient({ baseUrl: 'http://api.test', fetch: s.fetch });
    const err = await c.getInvoice(INV).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UbayApiError);
    expect((err as UbayApiError).code).toBe('INVOICE_EXPIRED');
    expect((err as UbayApiError).status).toBe(410);
    expect((err as UbayApiError).details).toEqual({ expiresAt: 1 });
  });

  it('rejects responses that do not match the schema', async () => {
    const s = stubFetch(() => json(200, { ...attemptFixture(), state: 'PAID_MAYBE' }));
    const c = createUbayClient({ baseUrl: 'http://api.test', fetch: s.fetch });
    await expect(c.getAttempt(ATT)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });

  it('maps network failures to NETWORK_ERROR', async () => {
    const c = createUbayClient({
      baseUrl: 'http://api.test',
      fetch: async () => {
        throw new TypeError('fetch failed');
      },
    });
    await expect(c.health()).rejects.toMatchObject({ code: 'NETWORK_ERROR', status: 0 });
  });

  it('handles 304 on status polling with If-None-Match', async () => {
    const s = stubFetch(() => new Response(null, { status: 304, headers: { etag: '"3"' } }));
    const c = createUbayClient({ baseUrl: 'http://api.test', fetch: s.fetch });
    const r = await c.getInvoiceStatus(INV, { etag: '"3"', waitSeconds: 20 });
    expect(r.notModified).toBe(true);
    expect(s.calls[0]?.url).toBe(`http://api.test/invoices/${INV}/status?waitSeconds=20`);
    expect(headersOf(s.calls[0]!)['if-none-match']).toBe('"3"');
  });
});
