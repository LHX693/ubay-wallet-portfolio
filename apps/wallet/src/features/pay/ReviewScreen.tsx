import { tr, useLocale } from '../../lib/i18n';
import { useMemo } from 'react';
import { encodeFunctionData, erc20Abi } from 'viem';
import type { Invoice } from '@ubay/shared';
import type { WalletConfig } from '../../config/chain';
import { Address, shortAddress } from '../../components/Address';
import { MockTag } from '../../components/MockTag';
import { formatDemoUsd } from '../../lib/format';
import { ExpiryCountdown } from './ExpiryCountdown';
import type { CheckResult } from './invoiceChecks';

export interface ReviewProps {
  invoice: Invoice;
  config: WalletConfig;
  smartAccount: string;
  checks: CheckResult;
  balance: bigint | null;
  balanceIsMock: boolean;
  serverOffsetMs: number;
  busy: boolean;
  canSign: boolean;
  stepLabel: string | null;
  onPay: () => void;
  onCancel: () => void;
  onExpire: () => void;
}

const bare = (s: string) => s.replace(' DEMOUSD', '');

export function ReviewScreen(p: ReviewProps) {
  useLocale();
  const { invoice, config, checks } = p;
  const amount = formatDemoUsd(invoice.amount);
  const merchant = invoice.merchant.name;
  const callBlocked = checks.blockers.some((b) => b.kind === 'call');
  const blocked = checks.blockers.length > 0;
  const disabled = blocked || p.busy || !p.canSign;
  const rawCalldata = useMemo(() => {
    try {
      return encodeFunctionData({
        abi: erc20Abi,
        functionName: 'transfer',
        args: [invoice.receivingAddress, BigInt(invoice.amount)],
      });
    } catch {
      return '—';
    }
  }, [invoice.receivingAddress, invoice.amount]);

  if (callBlocked) {
    return (
      <article className="ubay-card ubay-stack" role="alert">
        <h1>
          <span aria-hidden="true">✕ </span>{tr("Can't verify this payment")}</h1>
        <p>{tr("The payment we built doesn't match the invoice, so signing is blocked. Nothing was sent.")}</p>
        <button type="button" className="ubay-button ubay-button--secondary ubay-button--block" onClick={p.onCancel}>{tr("Back to merchant")}</button>
      </article>
    );
  }

  const decodedSentence = checks.decoded
    ? tr("Send {p0} to {p1}", { p0: formatDemoUsd(checks.decoded.amount), p1: shortAddress(checks.decoded.to, 5, 3) })
    : null;

  return (
    <article className="ubay-card ubay-stack" aria-labelledby="review-h">
      <h1 id="review-h">{tr("Pay ")}{tr(merchant)}</h1>
      <p className="ubay-amount ubay-amount--hero" aria-label={tr("Amount {p0}", { p0: amount })}>
        {tr(bare(amount))}<span className="ubay-amount__unit">DEMOUSD</span>
      </p>

      <dl className="ubay-kv">
        <dt>{tr("To")}</dt>
        <dd>
          {tr(merchant)} <Address value={invoice.receivingAddress} label={tr("Recipient address")} />
          <details className="wallet-expand">
            <summary>{tr("Show full address")}</summary>
            <Address value={invoice.receivingAddress} label={tr("Recipient address")} full />
          </details>
        </dd>
        <dt>{tr("Network")}</dt>
        <dd>
          {tr(config.networkName)} ({tr(invoice.chainId)})
        </dd>
        <dt>{tr("Token")}</dt>
        <dd>
          DEMOUSD <Address value={checks.token} label={tr("DEMOUSD token address")} />
          {checks.tokenUnverified && <MockTag why={tr("token address not configured; taken from the invoice")} />}
        </dd>
        <dt>{tr("From")}</dt>
        <dd>{tr("Your smart account ")}<Address value={p.smartAccount} label={tr("Your smart account")} />
        </dd>
        <dt>{tr("Gas")}</dt>
        <dd>{tr("Sponsored by Ubay – you pay 0 ETH")}</dd>
        <dt>{tr("Expires")}</dt>
        <dd>
          <ExpiryCountdown expiresAt={invoice.expiresAt} serverOffsetMs={p.serverOffsetMs} onExpire={p.onExpire} />
        </dd>
      </dl>

      {checks.decoded && (
        <div className="ubay-alert wallet-intent" data-testid="decoded-call">
          <div className="ubay-stack wallet-tight">
            <p>
              <strong>{tr("You are sending {p0} to {p1}", { p0: formatDemoUsd(checks.decoded.amount), p1: merchant })}
              </strong>{' '}
              {tr("({p0}) on {p1}.", { p0: shortAddress(checks.decoded.to), p1: config.networkName })}
            </p>
            <p>{tr("This is one token transfer and nothing else. No approvals, no other contracts.")}</p>
            <p>{tr("Gas is sponsored by Ubay. You pay 0 ETH.")}</p>
            <p>{tr("Signing uses the test key stored in this browser.")}</p>
          </div>
        </div>
      )}

      {checks.blockers.map((b) =>
        b.kind === 'balance' ? (
          <p key={b.kind} className="ubay-field__error" role="alert">{tr("Not enough DEMOUSD. You have ")}{tr(bare(formatDemoUsd(p.balance ?? 0n)))}{tr(", this invoice needs ")}{tr(bare(amount))}.
          </p>
        ) : (
          <div key={b.kind} className="ubay-alert ubay-alert--danger" role="alert">
            {tr(b.message)}{tr(". Signing is blocked, so nothing was sent.")}</div>
        ),
      )}
      {p.balanceIsMock && <p className="ubay-meta">{tr("Balance check skipped: the balance shown is a mock value.")}</p>}

      <button
        type="button"
        className="ubay-button ubay-button--primary ubay-button--block"
        disabled={disabled}
        aria-busy={p.busy}
        onClick={p.onPay}
      >
        {p.busy ? p.stepLabel ?? tr("Preparing payment…") : tr("Sign & Pay")}
      </button>
      {!p.busy && (
        <button type="button" className="ubay-button ubay-button--ghost ubay-button--block" onClick={p.onCancel}>{tr("Cancel")}</button>
      )}

      <details className="wallet-tech">
        <summary>{tr("Technical details")}</summary>
        <dl className="ubay-kv">
          <dt>{tr("Decoded call")}</dt>
          <dd>{tr(decodedSentence)}</dd>
          <dt>{tr("Call")}</dt>
          <dd className="wallet-break">{tr("DEMOUSD.transfer(")}{tr(shortAddress(invoice.receivingAddress))}, {tr(invoice.amount)})
          </dd>
          <dt>{tr("EntryPoint")}</dt>
          <dd>
            <Address value={config.entryPoint.address} label={tr("EntryPoint v0.8")} />{tr(" (v0.8)")}</dd>
          <dt>{tr("Account nonce")}</dt>
          <dd>{tr("Read from the EntryPoint when you sign (key 0)")}</dd>
          <dt>{tr("Paymaster")}</dt>
          <dd>{tr("Ubay test paymaster")}{config.paymaster ? (
              <>
                {' '}
                <Address value={config.paymaster} label={tr("Paymaster")} />
              </>
            ) : null}
          </dd>
          <dt>{tr("Invoice")}</dt>
          <dd className="wallet-break">{tr(invoice.id)}</dd>
          <dt>{tr("Raw calldata")}</dt>
          <dd>
            <code className="ubay-address ubay-address--full wallet-break">{tr(rawCalldata)}</code>
          </dd>
        </dl>
      </details>
    </article>
  );
}
