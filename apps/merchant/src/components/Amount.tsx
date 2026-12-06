import { tr, useLocale } from '../lib/i18n';
import { formatAmount, formatSignedDifference } from '../api/format';

export function Amount({ value, decimals = 6, symbol = 'DEMOUSD' }: { value: string | null | undefined; decimals?: number; symbol?: string | null }) {
  useLocale();
  if (value == null) return <span className="ubay-muted" aria-label={tr("none")}>—</span>;
  return (
    <span className="ubay-amount">
      {tr(formatAmount(value, decimals))}{symbol ? <span className="ubay-amount__unit">{tr(symbol)}</span> : null}
    </span>
  );
}

const TONE_LABEL = { zero: 'no difference', under: 'underpaid', over: 'overpaid' } as const;

/** verified − expected with explicit sign. Under = amber, over = green outline; arrow + label so color is not the only signal. */
export function Difference({ value, decimals = 6 }: { value: string | null | undefined; decimals?: number }) {
  useLocale();
  if (value == null) return <span className="ubay-muted" aria-label={tr("none")}>—</span>;
  const { text, display, tone } = formatSignedDifference(value, decimals);
  return (
    <span className={`diff diff--${tone}`} data-tone={tone} aria-label={tr("{p0} ({p1})", { p0: text, p1: TONE_LABEL[tone] })}>
      {tone === 'under' && <span aria-hidden="true">▼ </span>}
      {tone === 'over' && <span aria-hidden="true">▲ </span>}
      {tr(display)}
    </span>
  );
}
