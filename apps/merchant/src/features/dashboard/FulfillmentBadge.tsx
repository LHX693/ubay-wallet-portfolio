import { tr, useLocale } from '../../lib/i18n';
import type { InvoiceState } from '@ubay/shared';

/** "Fictional item unlocked" is shown ONLY when the invoice is PAID and a fulfillment exists. */
export function isUnlocked(state: InvoiceState, fulfilled: boolean): boolean {
  return state === 'PAID' && fulfilled;
}

export function FulfillmentBadge({ state, fulfilled }: { state: InvoiceState; fulfilled: boolean }) {
  useLocale();
  if (isUnlocked(state, fulfilled)) {
    return <span className="ubay-badge ubay-badge--paid">{tr("Fictional item unlocked")}</span>;
  }
  if (state === 'NEEDS_REVIEW') return <span className="ubay-meta">{tr("Held for review")}</span>;
  return <span className="ubay-muted" aria-label={tr("Not fulfilled")}>—</span>;
}
