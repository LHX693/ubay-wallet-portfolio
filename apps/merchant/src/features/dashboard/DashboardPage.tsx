import { tr, useLocale } from '../../lib/i18n';
import { useId } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMerchantInvoices } from '../../api/queries';
import { INVOICE_STATUS_COPY, InvoiceState, isInvoiceState } from '@ubay/shared';
import { errorText } from '../../components/ErrorNotice';
import { InvoiceTable } from './InvoiceTable';

export function DashboardPage() {
  useLocale();
  const [params, setParams] = useSearchParams();
  const raw = params.get('state') ?? '';
  const state: InvoiceState | '' = isInvoiceState(raw) ? raw : '';
  const q = useMerchantInvoices(state);
  const filterId = useId();

  return (
    <section aria-labelledby="dash-title">
      <div className="page-head">
        <h1 id="dash-title">{tr("Invoices")}</h1>
        <Link className="ubay-button ubay-button--primary" to="/shop">{tr("+ New DEMOUSD invoice")}</Link>
      </div>
      <div className="toolbar">
        <label htmlFor={filterId}>{tr("Filter by state")}</label>
        <select
          id={filterId}
          className="ubay-input select"
          value={state}
          onChange={(e) => {
            const v = e.target.value;
            setParams(v ? { state: v } : {}, { replace: true });
          }}
        >
          <option value="">{tr("All states")}</option>
          {InvoiceState.map((s) => <option key={s} value={s}>{tr(INVOICE_STATUS_COPY[s].label)}</option>)}
        </select>
        <span className="ubay-meta" aria-live="polite">
          {q.isFetching ? tr("Refreshing…") : q.data ? tr("{p0} invoice{p1}", { p0: q.data.items.length, p1: q.data.items.length === 1 ? '' : 's' }) : ''}
        </span>
      </div>
      {q.isPending && <div aria-busy="true" aria-label={tr("Loading invoices")} className="ubay-stack"><span className="ubay-skeleton" /><span className="ubay-skeleton" /><span className="ubay-skeleton" /></div>}
      {q.isError && (
        <div className="ubay-alert ubay-alert--danger" role="alert">
          <div><p className="ubay-alert__title">{tr("Couldn't load invoices.")}</p><p className="ubay-meta">{tr(errorText(q.error))}</p></div>
          <button type="button" className="ubay-button ubay-button--secondary ubay-button--sm" onClick={() => void q.refetch()}>{tr("Retry")}</button>
        </div>
      )}
      {q.data && <InvoiceTable rows={q.data.items} />}
    </section>
  );
}
