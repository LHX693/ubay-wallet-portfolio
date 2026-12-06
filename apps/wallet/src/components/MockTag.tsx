import { tr, useLocale } from '../lib/i18n';
export function MockTag({ why }: { why: string }) {
  useLocale();
  return (
    <span className="wallet-mock-tag" title={tr(why)} aria-label={tr("mock value: {p0}", { p0: why })}>{tr("mock")}</span>
  );
}
