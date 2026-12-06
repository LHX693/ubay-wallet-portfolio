import { tr, useLocale } from '../../lib/i18n';
import { Link, useParams } from 'react-router';
import { useInvoice } from '../../api/queries';
import { loadCheckoutLink } from '../../api/checkoutLinks';
import { chainName } from '../../api/format';
import { Amount } from '../../components/Amount';
import { CopyButton, ExplorerLink, Hash } from '../../components/Hash';
import { ErrorNotice, errorText } from '../../components/ErrorNotice';
import { findItemByRef } from '../shop/catalog';
import { unlockCodeOf } from '../dashboard/fulfillment';
import { Countdown } from './Countdown';
import { PayQr } from './PayQr';
import { StatusPanel } from './StatusPanel';

export function CheckoutPage() {
  useLocale();
  const { invoiceId = '' } = useParams();
  const q = useInvoice(invoiceId);
  const inv = q.data;

  if (q.isPending) {
    return (
      <section className="checkout" aria-busy="true" aria-label={tr("Loading order")}>
        <div className="ubay-card"><span className="ubay-skeleton" /><span className="ubay-skeleton" /><span className="ubay-skeleton qr-skeleton" /></div>
      </section>
    );
  }
  if (!inv) {
    return (
      <div className="ubay-alert ubay-alert--danger" role="alert">
        <div><p className="ubay-alert__title">{tr("We couldn't load this order.")}</p><p className="ubay-meta">{tr(errorText(q.error))}</p></div>
        <button type="button" className="ubay-button ubay-button--secondary ubay-button--sm" onClick={() => void q.refetch()}>{tr("Retry")}</button>
      </div>
    );
  }

  const item = findItemByRef(inv.externalRef);
  const itemName = inv.description ?? item?.name ?? 'Fictional item';
  const open = inv.state === 'AWAITING_PAYMENT' || inv.state === 'CONFIRMING';
  const txHash = inv.paidTxHash ?? inv.attempt?.bundleTxHash ?? null;
  const tok = inv.token;

  return (
    <section aria-labelledby="checkout-title" className="checkout">
      <div className="ubay-card">
        <p className="eyebrow">{tr(inv.merchant.name)}{tr(" · Order ")}{inv.externalRef ?? tr(inv.id)}</p>
        <h1 id="checkout-title" className="checkout__title">{tr("Fictional item: “{p0}”", { p0: itemName })}
        </h1>
        <div className="checkout__total">
          <span>{tr("Total ")}<Amount value={inv.amount} decimals={tok.decimals} symbol={tok.symbol} /></span>
          {open && <Countdown expiresAt={inv.expiresAt} serverNow={inv.serverNow} receivedAtMs={q.dataUpdatedAt} />}
        </div>

        <dl className="facts">
          <div><dt>{tr("Pay to")}</dt><dd><Hash value={inv.receivingAddress} label={tr("Receiving address")} /> <CopyButton value={inv.receivingAddress} label={tr("Copy receiving address")} /></dd></div>
          <div><dt>{tr("Network")}</dt><dd>{tr(chainName(inv.chainId))} ({tr(inv.chainId)})</dd></div>
          <div><dt>{tr("Token")}</dt><dd>{tr(tok.symbol)} <Hash value={tok.address} label={tr("Token address")} /></dd></div>
          <div><dt>{tr("Gas")}</dt><dd>{tr("Sponsored by Ubay – the buyer pays 0 ETH")}</dd></div>
        </dl>

        {inv.state === 'AWAITING_PAYMENT' && <PayQr url={loadCheckoutLink(inv.id)} invoiceId={inv.id} />}

        <StatusPanel
          state={inv.state}
          attempt={inv.attempt}
          confirmations={inv.confirmations}
          itemName={itemName}
          unlockCode={unlockCodeOf(inv.fulfillment)}
        />
        {inv.state === 'EXPIRED' && <Link className="ubay-button ubay-button--primary" to="/shop">{tr("Start a new order")}</Link>}
        {q.isError && <ErrorNotice error={q.error} what={tr("the latest status (showing the last known state)")} />}

        {txHash && (
          <p className="ubay-meta">{tr("Transaction ")}<Hash value={txHash} label={tr("Transaction hash")} />{' '}
            <ExplorerLink chainId={inv.chainId} kind="tx" value={txHash}>{tr("View on explorer")}</ExplorerLink></p>
        )}

        <p className="ubay-meta checkout__footer">{tr("This page shows the status reported by the Ubay API and updates automatically.")}{' '}
          <Link to={`/merchant/invoices/${inv.id}`}>{tr("Merchant view")}</Link>
        </p>
      </div>
    </section>
  );
}
