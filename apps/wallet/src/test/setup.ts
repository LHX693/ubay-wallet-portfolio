import { setLocale } from '@ubay/shared';
import { beforeEach } from 'vitest';
// Register jest-dom matchers on THIS vitest's expect (the /vitest entry can bind to the root
// workspace's different vitest copy).
import * as matchers from '@testing-library/jest-dom/matchers';
import { afterEach, expect } from 'vitest';
import { cleanup } from '@testing-library/react';

expect.extend(matchers);
(globalThis as Record<string, unknown>).__UBAY_SIM_STATE__ = null;

// Node >= 25 ships its own (often unusable) global localStorage that shadows jsdom's. Install a
// simple in-memory Storage when the global one is missing or broken.
class MemoryStorage {
  private m = new Map<string, string>();
  get length() { return this.m.size; }
  clear() { this.m.clear(); }
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  removeItem(k: string) { this.m.delete(k); }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
}
for (const name of ['localStorage', 'sessionStorage'] as const) {
  let ok = false;
  try {
    const s = (globalThis as Record<string, unknown>)[name] as Storage | undefined;
    s?.setItem('__probe', '1');
    s?.removeItem('__probe');
    ok = !!s;
  } catch {
    ok = false;
  }
  if (!ok) {
    const store = new MemoryStorage();
    Object.defineProperty(globalThis, name, { value: store, configurable: true, writable: true });
    if (typeof window !== 'undefined') Object.defineProperty(window, name, { value: store, configurable: true, writable: true });
  }
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
});

// Existing screen assertions explicitly exercise the English locale.
beforeEach(() => setLocale('en'));
