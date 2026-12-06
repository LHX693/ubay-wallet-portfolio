import { useEffect, useSyncExternalStore } from 'react';
import { getLocale, subscribeLocale, translate } from '@ubay/shared';

export { setLocale } from '@ubay/shared';
export const tr = translate;

export function useLocale() {
  const locale = useSyncExternalStore(subscribeLocale, getLocale, () => 'en' as const);
  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = tr('Demo Shop · Ubay checkout (testnet)');
  }, [locale]);
  return locale;
}
