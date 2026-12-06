import { tr, useLocale } from '../../lib/i18n';
import { type InvoiceState } from '@ubay/shared';
import { Hash } from '../../components/Hash';

export interface StatusPanelProps {
  state: InvoiceState;
  attempt?: { state: string; userOpHash: string | null } | null;
  confirmations?: { current: number; required: number } | null;
  itemName: string;
  unlockCode?: string | null;
}

type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';
interface View { tone: Tone; icon: string; title: string; body: string }

/**
 * Pure mapping from API state to checkout copy (03-frontend §3 "Checkout shows").
 * Only PAID may say "paid"/"unlocked"; a userOpHash or INCLUDED_SUCCESS never does.
 */
export function checkoutView(p: Pick<StatusPanelProps, 'state' | 'attempt' | 'confirmations' | 'itemName'>): View {
  switch (p.state) {
    case 'AWAITING_PAYMENT':
      if (p.attempt?.state === 'SUBMITTED') return { tone: 'info', icon: '◌', title: 'Confirming…', body: 'Submitted – waiting to be included.' };
      return { tone: 'neutral', icon: '○', title: 'Awaiting payment', body: 'Scan the code or open the link in Ubay Wallet.' };
    case 'CONFIRMING': {
      const c = p.confirmations;
      return {
        tone: 'info', icon: '◌',
        title: c && c.current > 0 ? tr('Confirming {p0}/{p1}', { p0: Math.min(c.current, c.required), p1: c.required }) : 'Confirming…',
        body: 'Payment detected. Waiting for confirmations before unlocking.',
      };
    }
    case 'PAID':
      return { tone: 'success', icon: '✓', title: tr("Paid – {p0} unlocked", { p0: p.itemName }), body: 'Demo Shop confirmed the payment on-chain.' };
    case 'NEEDS_REVIEW':
      return { tone: 'warning', icon: '!', title: 'Payment under review – no action needed', body: 'A payment arrived that did not match the order exactly. Demo Shop will review it before releasing the item.' };
    case 'EXPIRED':
      return { tone: 'danger', icon: '✕', title: 'Expired – create a new order', body: 'The payment window closed. Nothing was sent.' };
  }
}

export function StatusPanel(props: StatusPanelProps) {
  useLocale();
  const view = checkoutView(props);
  const { confirmations: c, attempt } = props;
  return (
    <div className={`status-panel status-panel--${view.tone}`} data-state={props.state}>
      <div aria-live="polite" aria-atomic="true">
        <p className="status-panel__title">
          <span className="status-panel__icon" aria-hidden="true">{tr(view.icon)}</span>
          <span><span className="ubay-visually-hidden">{tr("Status: ")}</span>{tr(view.title)}</span>
        </p>
        <p className="status-panel__body">{tr(view.body)}</p>
      </div>
      {props.state === 'CONFIRMING' && c && (
        <progress className="ubay-progress" max={c.required} value={Math.min(c.current, c.required)} aria-label={tr("Confirmations {p0} of {p1}", { p0: c.current, p1: c.required })}>
          {tr(c.current)}/{tr(c.required)}
        </progress>
      )}
      {attempt?.userOpHash && (props.state === 'CONFIRMING' || props.state === 'AWAITING_PAYMENT') && (
        <p className="ubay-meta">{tr("Operation ")}<Hash value={attempt.userOpHash} label={tr("User operation hash")} /></p>
      )}
      {props.state === 'PAID' && (
        <div className="unlock" data-testid="fulfillment-unlocked">
          <p className="unlock__label">{tr("Fictional item unlocked")}</p>
          {props.unlockCode
            ? <p className="unlock__code">{tr("Unlock code ")}<code>{tr(props.unlockCode)}</code></p>
            : <p className="ubay-meta">{tr("Loading unlock code…")}</p>}
        </div>
      )}
    </div>
  );
}
