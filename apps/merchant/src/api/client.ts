import { createUbayClient, type CreateInvoiceRequest, type InvoiceState } from '@ubay/shared';
import { API_URL, MERCHANT_KEY } from '../config';

/** Merchant-side client: every call uses the merchant API key. */
export const api = createUbayClient({ baseUrl: API_URL, auth: MERCHANT_KEY });

let nextScenario: string | null = null;
/** Demo tooling: X-Mock-Scenario header applied to the next invoice creation (mock API only). */
export function setNextMockScenario(s: string | null) { nextScenario = s; }
export function getNextMockScenario() { return nextScenario; }

export function createInvoice(body: CreateInvoiceRequest) {
  const headers: Record<string, string> = nextScenario ? { 'X-Mock-Scenario': nextScenario } : {};
  return api.createInvoice(body, { headers });
}

export const getInvoice = (id: string) => api.getInvoice(id);
export const listMerchantInvoices = (state?: InvoiceState | '') => api.listMerchantInvoices(state ? { state, limit: 50 } : { limit: 50 });
export const getMerchantInvoice = (id: string) => api.getMerchantInvoice(id);

export async function resetMock(): Promise<void> {
  const res = await fetch(`${API_URL.replace(/\/+$/, '')}/__mock/reset`, { method: 'POST', headers: { 'Idempotency-Key': crypto.randomUUID() } });
  if (!res.ok) throw new Error(`Mock reset failed (HTTP ${res.status})`);
}
