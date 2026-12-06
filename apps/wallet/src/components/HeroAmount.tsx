import { tr, useLocale } from '../lib/i18n';
import type { ReactNode } from 'react';
import { formatDemoUsd } from '../lib/format';

/** Hero amount: "10.00" + smaller "DEMOUSD" unit, so it fits one line at 360 px (DESIGN_QA §9). */
export function HeroAmount({ value, children }: { value: bigint | string; children?: ReactNode }) {
  useLocale();
  const text = formatDemoUsd(value);
  const [num, unit] = text.split(' ');
  return (
    <p className="ubay-amount ubay-amount--hero" aria-label={tr("Amount {p0}", { p0: text })}>
      {tr(num)}
      <span className="ubay-amount__unit">{tr(unit)}</span>
      {tr(children)}
    </p>
  );
}
