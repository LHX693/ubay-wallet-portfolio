import { zhTW } from './locales/zh-TW.js';

export type Locale = 'en' | 'zh-TW';
export const LOCALE_STORAGE_KEY = 'ubay.locale';
const listeners = new Set<() => void>();
let current: Locale | undefined;
let listening = false;

function savedLocale(): Locale | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    // Cookies share a preference between the wallet and merchant on different local ports.
    const cookie = document.cookie.match(/(?:^|; )ubay_locale=(en|zh-TW)(?:;|$)/)?.[1];
    if (cookie === 'en' || cookie === 'zh-TW') return cookie;
  } catch { /* Storage restrictions must not prevent using the app. */ }
  try {
    const value = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    if (value === 'en' || value === 'zh-TW') return value;
  } catch { /* Keep the preference in memory when storage is unavailable. */ }
  return undefined;
}

export function getLocale(): Locale {
  return current ??= savedLocale() ?? (typeof window === 'undefined' ? 'en' : 'zh-TW');
}

function notify(locale: Locale): void {
  const changed = current !== locale;
  current = locale;
  if (typeof document !== 'undefined') document.documentElement.lang = locale;
  if (changed) listeners.forEach((listener) => listener());
}

export function setLocale(locale: Locale): void {
  if (locale !== 'en' && locale !== 'zh-TW') return;
  try { window.localStorage.setItem(LOCALE_STORAGE_KEY, locale); } catch { /* Memory fallback. */ }
  try { document.cookie = `ubay_locale=${locale}; Path=/; Max-Age=31536000; SameSite=Lax`; } catch { /* Memory fallback. */ }
  notify(locale);
}

export function subscribeLocale(listener: () => void): () => void {
  listeners.add(listener);
  if (!listening && typeof window !== 'undefined') {
    const sync = () => { const locale = savedLocale(); if (locale) notify(locale); };
    window.addEventListener('storage', sync);
    window.addEventListener('focus', sync);
    window.addEventListener('pageshow', sync);
    document.addEventListener('visibilitychange', sync);
    listening = true;
  }
  return () => { listeners.delete(listener); };
}

type Values = Readonly<Record<string, unknown>>;

/** Translate UI copy only; numbers, React elements, addresses and unknown messages pass through. */
export function translate<T>(message: T, values?: Values, locale: Locale = getLocale()): T {
  if (typeof message !== 'string') return message;
  const key = message.trim().replace(/\u00a0/g, ' ');
  const translated = locale === 'zh-TW' ? zhTW[key] : undefined;
  let text = translated === undefined
    ? message
    : message.slice(0, message.length - message.trimStart().length) + translated + message.slice(message.trimEnd().length);
  if (values) {
    text = text.replace(/\{([A-Za-z0-9_]+)\}/g, (placeholder, name: string) =>
      name in values ? String(translate(values[name], undefined, locale) ?? '') : placeholder);
  }
  return text as T;
}
