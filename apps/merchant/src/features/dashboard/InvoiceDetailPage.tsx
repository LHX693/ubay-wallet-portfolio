import { tr, useLocale } from '../../lib/i18n';
import { Link, useParams } from 'react-router';
import { useMerchantInvoice } from '../../api/queries';
import type { MerchantInvoiceDetail, ReviewReason } from '@ubay/shared';
import { chainName, formatAmount, formatSignedDifference, formatTimestamp } from '../../api/format';
import { AttemptBadge, ClassificationBadge, StateBadge } from '../../components/StateBadge';
import { Amount, Difference } from '../../components/Amount';
import { ExplorerLink, Hash } from '../../components/Hash';
import { ErrorNotice } from '../../components/ErrorNotice';
import { FulfillmentBadge } from './FulfillmentBadge';
import { unlockCodeOf } from './fulfillment';
import { actorLabel, buildStory, eventLabel, releaseChecklist } from './auditStory';
import { exceptionLabel } from './InvoiceTable';

const REASON_LABEL: Record<ReviewReason, string> = { UNDERPAID: 'Underpaid', OVERPAID: 'Overpaid', LATE: 'Received after expiry' };

export function InvoiceDetail({ data: d }: { data: MerchantInvoiceDetail }) {
  useLocale();
  const inv = d.invoice;
  const dec = inv.token.decimals;
  const sym = inv.token.symbol;
  const verified = d.summary.verifiedAmount;
  const diff = d.summary.difference;
  const story = buildStory(d);
  const code = unlockCodeOf(d.fulfillment);
  const diffText = diff != null ? formatSignedDifference(diff, dec).display : null;
  const checklist = releaseChecklist(d);

  return (
    <article aria-labelledby="inv-title" className="ubay-stack">
      <p><Link to="/merchant">{tr("← All invoices")}</Link></p>
      <header className="page-head">
        <h1 id="inv-title">{tr("Invoice ")}<code title={tr(inv.id)}>{tr(inv.id)}</code></h1>
        <div aria-live="polite"><StateBadge state={inv.state} /></div>
      </header>

      {inv.state === 'NEEDS_REVIEW' && (
        <div className="ubay-alert ubay-alert--warning" role="status">
          <div>
            <p className="ubay-alert__title">{tr("Exception: ")}{REASON_LABEL[inv.reviewReason ?? 'UNDERPAID'] ?? tr("Needs review")}{tr(" – verified ")}{verified != null ? tr(formatAmount(verified, dec)) : '—'}{tr(", expected ")}{tr(formatAmount(inv.amount, dec))}{diffText ? tr(" (diff {p0})", { p0: diffText }) : ''}
            </p>
            <p>{tr("Fulfillment: none – manual review required in P0.")}</p>
          </div>
        </div>
      )}

      <section className="ubay-card" aria-labelledby="story-title">
        <h2 id="story-title" className="ubay-card__title">{tr("What happened")}</h2>
        <ol className="story">
          {story.map((l) => (
            <li key={l.key} className={`story__item story__item--${l.tone}`}>
              <p className="story__heading">{tr(l.heading)}</p>
              <p>{tr(l.text)}</p>
            </li>
          ))}
        </ol>
      </section>

      {checklist && (
        <section className="ubay-alert ubay-alert--success" aria-labelledby="why-title">
          <div>
            <h2 id="why-title" className="ubay-alert__title">{tr("Why released")}</h2>
            <ul className="checklist">
              {checklist.map((c) => (
                <li key={c.text} data-ok={c.ok}><span aria-hidden="true">{c.ok ? '✓' : '✕'}</span> <span className="ubay-visually-hidden">{c.ok ? tr("Passed:") : tr("Failed:")}</span> {tr(c.text)}</li>
              ))}
            </ul>
          </div>
        </section>
      )}

      <section className="ubay-card" aria-labelledby="summary-title">
        <h2 id="summary-title" className="ubay-card__title">{tr("Summary")}</h2>
        <dl className="ubay-kv summary-kv">
          <dt>{tr("External ref")}</dt><dd>{inv.externalRef ?? '—'}</dd>
          <dt>{tr("Expected")}</dt><dd><Amount value={inv.amount} decimals={dec} symbol={sym} /></dd>
          <dt>{tr("Verified")}</dt><dd><Amount value={verified} decimals={dec} symbol={sym} /></dd>
          <dt>{tr("Difference")}</dt><dd><Difference value={diff} decimals={dec} /></dd>
          <dt>{tr("Receiving address")}</dt><dd><Hash value={inv.receivingAddress} label={tr("Receiving address")} /> <ExplorerLink chainId={inv.chainId} kind="address" value={inv.receivingAddress} /></dd>
          <dt>{tr("Buyer")}</dt><dd><Hash value={inv.buyerAddress} label={tr("Buyer address")} /></dd>
          <dt>{tr("Network")}</dt><dd>{tr(chainName(inv.chainId))} ({tr(inv.chainId)}) · {tr(sym)}</dd>
          <dt>{tr("Expires")}</dt><dd>{tr(formatTimestamp(inv.expiresAt))}</dd>
          {d.summary.exceptions.length > 0 && (<><dt>{tr("Exceptions")}</dt><dd>{tr(d.summary.exceptions.map(exceptionLabel).join(', '))}</dd></>)}
        </dl>
      </section>

      <section className="ubay-card" aria-labelledby="att-title">
        <h2 id="att-title" className="ubay-card__title">{tr("Attempts ({p0})", { p0: d.attempts.length })}</h2>
        {d.attempts.length === 0 ? <p className="ubay-muted">{tr("No payment attempts yet.")}</p> : (
          <ol className="rows">
            {d.attempts.map((a) => {
              const tx = a.bundleTxHash;
              const code = a.sponsorDenyCode ?? a.resolutionReason ?? a.submitError;
              return (
                <li key={a.id} className="row-item">
                  <span className="row-item__seq">#{tr(a.seq)}</span>
                  <AttemptBadge state={a.state} />
                  {code && <code className="ubay-meta">{tr(code)}</code>}
                  {a.userOpHash && <span className="ubay-meta">{tr("op ")}<Hash value={a.userOpHash} label={tr("User operation hash")} /></span>}
                  {tx && <span className="ubay-meta">{tr("tx ")}<Hash value={tx} label={tr("Transaction hash")} /> <ExplorerLink chainId={inv.chainId} kind="tx" value={tx} /></span>}
                  {(a.state === 'INCLUDED_SUCCESS' || a.state === 'INCLUDED_REVERTED') && !a.resolvedAt && (
                    <span className="ubay-meta">{tr("conf ")}{tr(a.confirmations.current)}/{tr(a.confirmations.required)}</span>
                  )}
                  <span className="ubay-meta">{tr(formatTimestamp(a.createdAt))}</span>
                </li>
              );
            })}
          </ol>
        )}
      </section>

      <section className="ubay-card" aria-labelledby="vt-title">
        <h2 id="vt-title" className="ubay-card__title">{tr("Verified transfers ({p0})", { p0: d.transfers.length })}</h2>
        {d.transfers.length === 0 ? <p className="ubay-muted">{tr("No on-chain transfers verified yet.")}</p> : (
          <ol className="rows">
            {d.transfers.map((t) => (
              <li key={`${t.txHash}-${t.logIndex}`} className="row-item">
                <ClassificationBadge classification={t.classification} />
                <Amount value={t.amount} decimals={dec} symbol={sym} />
                <span className="ubay-meta">{tr("from ")}<Hash value={t.from} label={tr("From address")} /></span>
                <span className="ubay-meta">{tr("tx ")}<Hash value={t.txHash} label={tr("Transaction hash")} />{tr(" log ")}{tr(t.logIndex)}</span>
                <span className="ubay-meta">{tr("conf ")}{tr(Math.min(t.confirmations, inv.confirmations.required))}/{tr(inv.confirmations.required)}</span>
                <span className="ubay-meta">{tr("via ")}{t.source === 'ADDRESS_SCAN' ? tr("address scan") : tr("attempt receipt")}</span>
                <ExplorerLink chainId={inv.chainId} kind="tx" value={t.txHash} href={t.explorerUrl} />
              </li>
            ))}
          </ol>
        )}
      </section>

      <section className="ubay-card" aria-labelledby="ff-title">
        <h2 id="ff-title" className="ubay-card__title">{tr("Fulfillment")}</h2>
        {d.fulfillment && inv.state === 'PAID' ? (
          <p className="ubay-row">
            <FulfillmentBadge state={inv.state} fulfilled />
            <span className="ubay-meta">{tr("Record ")}{tr(String(d.fulfillment.id))} · {tr(formatTimestamp(d.fulfillment.createdAt))}</span>
            {code && <span>{tr("Unlock code ")}<code>{tr(code)}</code></span>}
          </p>
        ) : d.fulfillment ? (
          <p className="ubay-alert ubay-alert--danger" role="alert">{tr("A fulfillment record exists but the invoice is ")}{tr(inv.state)}{tr(". This is unexpected.")}</p>
        ) : (
          <p className="ubay-muted">{inv.state === 'NEEDS_REVIEW' ? tr("None – manual review required.") : tr("None.")}</p>
        )}
      </section>

      <section className="ubay-card" aria-labelledby="audit-title">
        <h2 id="audit-title" className="ubay-card__title">{tr("Audit timeline")}</h2>
        {d.audit.length === 0 ? <p className="ubay-muted">{tr("No audit events.")}</p> : (
          <ol className="timeline">
            {d.audit.map((e) => (
              <li key={String(e.id)} className="timeline__item">
                <time className="ubay-meta" dateTime={new Date(e.at * 1000).toISOString()}>{tr(formatTimestamp(e.at))}</time>
                <div>
                  <p><strong>{tr(actorLabel(e.actor))}</strong> · {tr(eventLabel(e))}</p>
                  <p className="ubay-meta"><code>{tr(e.event)}</code> · {tr(e.entityType)} <code title={tr(e.entityId)}>{tr(e.entityId)}</code></p>
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>
    </article>
  );
}

export function InvoiceDetailPage() {
  useLocale();
  const { id = '' } = useParams();
  const q = useMerchantInvoice(id);
  if (q.isPending) return <p aria-busy="true">{tr("Loading invoice…")}</p>;
  if (q.isError) return <ErrorNotice error={q.error} what={tr("the invoice")} />;
  return <InvoiceDetail data={q.data} />;
}
