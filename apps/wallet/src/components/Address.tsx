import { tr, useLocale } from '../lib/i18n';
export function shortAddress(a: string, head = 6, tail = 4): string {
  return a.length <= head + tail + 1 ? a : `${a.slice(0, head)}…${a.slice(-tail)}`;
}

/** Shortened visually; full value in aria-label and title (section 03 §6). */
export function Address({ value, label, full = false }: { value: string; label?: string; full?: boolean }) {
  useLocale();
  const aria = label ? `${label}: ${value}` : value;
  return (
    <span className={full ? 'ubay-address ubay-address--full' : 'ubay-address'} title={tr(value)} aria-label={tr(aria)}>
      <span aria-hidden="true">{full ? tr(value) : tr(shortAddress(value))}</span>
    </span>
  );
}
