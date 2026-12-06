import { tr, useLocale } from '../lib/i18n';
import {
  ATTEMPT_AUDIT_COPY,
  INVOICE_STATUS_COPY,
  TRANSFER_CLASSIFICATION_COPY,
  type AttemptState,
  type BadgeVariant,
  type InvoiceState,
  type TransferClassification,
} from '@ubay/shared';

/** Badge copy + variant come from @ubay/shared ui-status (PRODUCT_DESIGN.md §7). */
export function stateBadge(state: InvoiceState): { label: string; modifier: BadgeVariant } {
  const c = INVOICE_STATUS_COPY[state];
  return { label: c.label, modifier: c.badge };
}

const CLASSIFICATION_BADGE: Record<TransferClassification, BadgeVariant> = {
  EXACT: 'paid', UNDERPAID: 'review', OVERPAID: 'review', LATE: 'review',
  DUPLICATE_AFTER_PAID: 'review', EXTRA_ON_REVIEW: 'review',
  UNMATCHED_WRONG_TOKEN: 'failed', UNMATCHED_WRONG_SENDER: 'failed', UNMATCHED_WRONG_DESTINATION: 'failed',
};

function Badge({ modifier, label, code }: { modifier: BadgeVariant; label: string; code?: string }) {
  useLocale();
  return (
    <span className={`ubay-badge ubay-badge--${modifier}`} title={tr(code)} data-code={code}>
      {tr(label)}
    </span>
  );
}

export function StateBadge({ state }: { state: InvoiceState }) {
  useLocale();
  const b = stateBadge(state);
  return <Badge modifier={b.modifier} label={tr(b.label)} code={state} />;
}

export function AttemptBadge({ state }: { state: AttemptState }) {
  useLocale();
  const c = ATTEMPT_AUDIT_COPY[state];
  return <Badge modifier={c.badge} label={tr(c.label)} code={state} />;
}

export function ClassificationBadge({ classification }: { classification: TransferClassification }) {
  useLocale();
  return <Badge modifier={CLASSIFICATION_BADGE[classification]} label={tr(TRANSFER_CLASSIFICATION_COPY[classification])} code={classification} />;
}
