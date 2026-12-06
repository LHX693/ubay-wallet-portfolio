import { tr, useLocale } from '../../lib/i18n';
import { ATTEMPT_ERROR_COPY, type Invoice, type InvoiceStatus } from '@ubay/shared';
import type { WalletConfig } from '../../config/chain';
import { Address } from '../../components/Address';
import { CopyButton } from '../../components/CopyButton';
import { formatDemoUsd } from '../../lib/format';
import { confirmingText, VIEW_COPY, type PayView } from './paymentView';
import { sponsorErrorCopy } from './errorCopy';

export interface StatusScreenProps {
  view: Exclude<PayView, 'review'>;
  invoice: Invoice;
  status: InvoiceStatus | undefined;
  userOpHash: string | null | undefined;
  config: WalletConfig;
  signerAddress: string;
  newBalance: bigint | null;
  sponsorErrorCode: string | null;
  canTryAgain: boolean;
  busy: boolean;
  onTryAgain: () => void;
  onBackToMerchant: () => void;
  onBackToWallet: () => void;
}

export function StatusScreen(p: StatusScreenProps) {
  const locale = useLocale();
  const merchant = p.invoice.merchant.name;
  const amount = formatDemoUsd(p.invoice.amount);
  const conf = p.status?.confirmations;
  const txHash = p.invoice.paidTxHash ?? p.status?.attempt?.txHash ?? null;
  const explorer = p.config.explorer;

  let icon: string = VIEW_COPY[p.view].icon;
  let heading = VIEW_COPY[p.view].heading;
  let body: string | null = null;
  let tone: 'progress' | 'success' | 'warning' | 'danger' = 'progress';
  let action: 'tryAgain' | 'backToMerchant' | 'backToWallet' | null = null;
  let code: string | null = null;

  switch (p.view) {
    case 'preparing':
      body = 'Getting Ubay gas sponsorship and signing with your test key. Nothing has been sent yet.';
      break;
    case 'submitted':
      body = null;
      break;
    case 'confirming':
      heading = confirmingText(conf?.current, conf?.required);
      break;
    case 'checking':
      body = "This can take a minute. Please don't pay again.";
      break;
    case 'receipt':
      tone = 'success';
      body = tr("{p0} confirmed your payment.", { p0: merchant });
      action = 'backToWallet';
      break;
    case 'needs_review':
      tone = 'warning';
      body =
        p.invoice.reviewReason === 'LATE'
          ? tr("Your payment arrived after the invoice expired. {p0} will review it; you don't need to pay again.", { p0: merchant })
          : tr("{p0} received a payment that doesn't exactly match this {p1} invoice. They'll sort it out; you don't need to do anything or pay again.", { p0: merchant, p1: amount });
      action = 'backToMerchant';
      break;
    case 'expired':
      tone = 'warning';
      body = tr("The payment window closed at {p0}. Nothing was sent. Ask the merchant for a new invoice.", { p0: new Date(p.invoice.expiresAt * 1000).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }) });
      action = 'backToMerchant';
      break;
    case 'failed_reverted':
      tone = 'danger';
      body = ATTEMPT_ERROR_COPY.INCLUDED_REVERTED.body;
      action = p.canTryAgain ? 'tryAgain' : 'backToMerchant';
      break;
    case 'failed_dropped':
      tone = 'danger';
      body = ATTEMPT_ERROR_COPY.DROPPED.body;
      action = p.canTryAgain ? 'tryAgain' : 'backToMerchant';
      break;
    case 'sponsor_error': {
      tone = 'danger';
      const c = sponsorErrorCopy(p.sponsorErrorCode);
      heading = c.heading;
      body = c.body;
      code = c.code;
      icon = '✕';
      // Try again ONLY for SPONSOR_UNAVAILABLE (attempt still CREATED); never a buyer-paid fallback.
      action = c.retryable && p.canTryAgain ? 'tryAgain' : 'backToMerchant';
      break;
    }
  }

  const inProgress = tone === 'progress';
  const isError = tone === 'danger' || p.view === 'expired';

  return (
    <article className={`ubay-card ubay-stack wallet-status wallet-status--${tone}`} aria-labelledby="status-h">
      <div className="ubay-stack" role={isError ? 'alert' : undefined}>
        <div className="ubay-row">
          <span className={`wallet-status-icon${inProgress ? ' wallet-status-icon--spin' : ''}`} aria-hidden="true">
            {tr(icon)}
          </span>
          <h1 id="status-h">{tr(heading)}</h1>
        </div>
        {body && <p>{tr(body)}</p>}
      </div>

      {p.view === 'confirming' && conf && (
        <div>
          <progress className="ubay-progress" max={conf.required} value={Math.min(conf.current, conf.required)} aria-label={tr("Confirmations {p0} of {p1}", { p0: conf.current, p1: conf.required })} />
          <p className="ubay-meta">{tr("Confirmations ")}{tr(Math.min(conf.current, conf.required))} / {tr(conf.required)}
          </p>
        </div>
      )}

      <dl className="ubay-kv">
        <dt>{tr("Amount")}</dt>
        <dd>
          {tr(amount)} → {tr(merchant)}
        </dd>
        {p.view === 'receipt' && (
          <>
            <dt>{tr("Gas paid by")}</dt>
            <dd>{tr("Ubay (sponsor) – you paid 0 ETH")}</dd>
            <dt>{tr("Signed by")}</dt>
            <dd>{tr("Your test signer ")}<Address value={p.signerAddress} label={tr("Test signer")} />
            </dd>
            {p.newBalance != null && (
              <>
                <dt>{tr("New balance")}</dt>
                <dd>{tr(formatDemoUsd(p.newBalance))}</dd>
              </>
            )}
          </>
        )}
        {p.userOpHash && (
          <>
            <dt>{tr("Operation")}</dt>
            <dd>
              <span className="ubay-row wallet-end">
                <Address value={p.userOpHash} label={tr("UserOperation hash")} />
                <CopyButton value={p.userOpHash} label={tr("Copy operation hash")} toast={tr("Operation hash copied")} />
              </span>
            </dd>
          </>
        )}
        {txHash && (
          <>
            <dt>{tr("Tx")}</dt>
            <dd>
              <Address value={txHash} label={tr("Transaction hash")} />
            </dd>
          </>
        )}
        <dt>{tr("Invoice")}</dt>
        <dd className="wallet-break">
          {tr(p.invoice.id)}
          {p.view === 'receipt' && p.invoice.fulfillment && (
            <> · {new Date(p.invoice.fulfillment.createdAt * 1000).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })}</>
          )}
        </dd>
      </dl>
      {code && <p className="ubay-meta">{tr("Code: ")}{tr(code)}</p>}
      {inProgress && p.view !== 'preparing' && (
        <p className="ubay-meta">{tr("Keep this page open or come back later – we'll pick up where you left off.")}</p>
      )}

      {explorer && (txHash || p.userOpHash) && (
        <a
          className="ubay-button ubay-button--secondary"
          href={txHash ? explorer.txUrl(txHash) : explorer.userOpUrl(p.userOpHash!)}
          target="_blank"
          rel="noreferrer noopener"
        >{tr("View on ")}{txHash ? tr(explorer.name) : tr("JiffyScan")} ↗
        </a>
      )}

      {action === 'tryAgain' && (
        <button type="button" className="ubay-button ubay-button--primary ubay-button--block" onClick={p.onTryAgain} disabled={p.busy}>{tr("Try again")}</button>
      )}
      {action === 'backToMerchant' && (
        <button type="button" className="ubay-button ubay-button--secondary ubay-button--block" onClick={p.onBackToMerchant}>{tr("Back to merchant")}</button>
      )}
      {action === 'backToWallet' && (
        <>
          <button type="button" className="ubay-button ubay-button--primary ubay-button--block" onClick={p.onBackToWallet}>{tr("Back to wallet")}</button>
          <button type="button" className="ubay-button ubay-button--ghost ubay-button--block" onClick={p.onBackToMerchant}>{tr("Back to ")}{tr(merchant)}
          </button>
        </>
      )}
    </article>
  );
}
