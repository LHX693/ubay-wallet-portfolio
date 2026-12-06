import { setLocale, tr, useLocale } from '../lib/i18n';

export function LanguageSwitcher() {
  const locale = useLocale();
  return (
    <select className="ubay-input language-switcher" aria-label={tr('Language')} value={locale}
      onChange={(event) => setLocale(event.target.value === 'en' ? 'en' : 'zh-TW')}>
      <option value="zh-TW" lang="zh-Hant">繁體中文</option>
      <option value="en" lang="en">English</option>
    </select>
  );
}
