import { tr, useLocale } from '../../lib/i18n';
import { Link } from 'react-router';
import { TRANSFER_CLASSIFICATION_COPY, type MerchantInvoiceSummary, type TransferClassification } from '@ubay/shared';
import { StateBadge } from '../../components/StateBadge';
import { Amount, Difference } from '../../components/Amount';
import { FulfillmentBadge } from './FulfillmentBadge';
import { shortHex } from '../../api/format';

export function exceptionLabel(code: TransferClassification): string {
  return TRANSFER_CLASSIFICATION_COPY[code];
}

export function InvoiceTable({ rows }: { rows: MerchantInvoiceSummary[] }) {
  useLocale();
  if (rows.length === 0) {
    return <div className="empty ubay-card ubay-stack"><p>{tr("No invoices yet. Create a 10 DEMOUSD test invoice to start the demo.")}</p><p><Link className="ubay-button ubay-button--primary" to="/shop">{tr("Open the demo shop")}</Link></p></div>;
  }
  return (
    <div className="ubay-table-wrap">
      <table className="ubay-table invoice-table">
        <caption className="ubay-visually-hidden">{tr("Invoices, newest first")}</caption>
        <thead>
          <tr>
            <th scope="col">{tr("Invoice")}</th>
            <th scope="col">{tr("External ref")}</th>
            <th scope="col">{tr("State")}</th>
            <th scope="col" className="ubay-num">{tr("Expected")}</th>
            <th scope="col" className="ubay-num">{tr("Verified")}</th>
            <th scope="col" className="ubay-num">{tr("Difference")}</th>
            <th scope="col" className="ubay-num">{tr("Attempts")}</th>
            <th scope="col">{tr("Exceptions")}</th>
            <th scope="col">{tr("Fulfillment")}</th>
            <th scope="col">{tr("Explorer")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} data-state={r.state}>
              <td data-label={tr("Invoice")}>
                <Link to={`/merchant/invoices/${r.id}`} title={tr(r.id)} aria-label={tr("Invoice {p0}", { p0: r.id })}>
                  <code>{tr(shortHex(r.id, 8, 4))}</code>
                </Link>
              </td>
              <td data-label={tr("External ref")}>{r.externalRef ?? <span className="ubay-muted">—</span>}</td>
              <td data-label={tr("State")}><StateBadge state={r.state} /></td>
              <td data-label={tr("Expected")} className="ubay-num"><Amount value={r.expectedAmount} symbol={null} /></td>
              <td data-label={tr("Verified")} className="ubay-num"><Amount value={r.verifiedAmount} symbol={null} /></td>
              <td data-label={tr("Difference")} className="ubay-num"><Difference value={r.difference} /></td>
              <td data-label={tr("Attempts")} className="ubay-num">{tr(r.attempts)}</td>
              <td data-label={tr("Exceptions")}>
                {r.exceptions.length === 0
                  ? <span className="ubay-muted">—</span>
                  : <ul className="chips">{r.exceptions.map((e, i) => <li key={`${e}-${i}`} className="chip chip--warning" title={tr(e)}>{tr(exceptionLabel(e))}</li>)}</ul>}
              </td>
              <td data-label={tr("Fulfillment")}><FulfillmentBadge state={r.state} fulfilled={r.fulfilled} /></td>
              <td data-label={tr("Explorer")}>
                {r.explorerUrl
                  ? <a href={r.explorerUrl} target="_blank" rel="noreferrer noopener" className="explorer-link">{tr("Tx")}<span aria-hidden="true"> ↗</span><span className="ubay-visually-hidden">{tr(" for ")}{tr(r.id)}{tr(" (opens in a new tab)")}</span></a>
                  : <span className="ubay-muted">—</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
