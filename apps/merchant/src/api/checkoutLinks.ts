// The checkout URL (with the one-time checkout token in its fragment) is returned only by
// POST /invoices. The shop keeps it in sessionStorage so the checkout page survives a reload.
const KEY = 'ubay.merchant.checkoutLinks';

function readAll(): Record<string, string> {
  try { return JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as Record<string, string>; } catch { return {}; }
}

export function saveCheckoutLink(id: string, checkoutUrl: string) {
  try { sessionStorage.setItem(KEY, JSON.stringify({ ...readAll(), [id]: checkoutUrl })); } catch { /* ignore */ }
}

export function loadCheckoutLink(id: string): string | undefined {
  return readAll()[id];
}
