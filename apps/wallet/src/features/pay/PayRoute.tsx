import { tr, useLocale } from '../../lib/i18n';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import { ApiError } from '../../api/client';
import { API_ERROR_COPY, InvoiceIdSchema, type ErrorCopy } from '@ubay/shared';

/** Checkout token from the URL fragment, e.g. `ct_9Hq...` (opaque; only shape-checked here). */
export const CHECKOUT_TOKEN_RE = /^[A-Za-z0-9_-]{16,256}$/;
import { useWallet } from '../../wallet/WalletProvider';
import { useBalances, useNetwork } from '../../wallet/useNetwork';
import { usePaymentFlow } from './usePaymentFlow';
import { checkInvoice } from './invoiceChecks';
import { ReviewScreen } from './ReviewScreen';
import { StatusScreen } from './StatusScreen';
import { VIEW_COPY } from './paymentView';
import type { FlowStep } from './paymentFlow';

const tokenKey = (id: string) => `ubay.checkoutToken.${id}`;

/**
 * Reads the checkout token from the URL fragment (`#ct_...`), keeps it in sessionStorage and removes it
 * from the address bar. Returns null if missing/malformed.
 */
export function takeCheckoutToken(invoiceId: string, hash: string): string | null {
  const fromHash = hash.replace(/^#/, '');
  if (fromHash) {
    if (!CHECKOUT_TOKEN_RE.test(fromHash)) return null;
    try {
      sessionStorage.setItem(tokenKey(invoiceId), fromHash);
    } catch {
      /* memory only */
    }
    try {
      history.replaceState(history.state, '', window.location.pathname + window.location.search);
    } catch {
      /* ignore */
    }
    return fromHash;
  }
  try {
    const stored = sessionStorage.getItem(tokenKey(invoiceId));
    return stored && CHECKOUT_TOKEN_RE.test(stored) ? stored : null;
  } catch {
    return null;
  }
}

export function PayRoute() {
  useLocale();
  const { invoiceId = '' } = useParams();
  const location = useLocation();
  const validId = InvoiceIdSchema.safeParse(invoiceId).success;
  const [token] = useState(() => (validId ? takeCheckoutToken(invoiceId, location.hash) : null));

  useEffect(() => {
    if (import.meta.env.DEV && location.search) {
      console.warn('[ubay-wallet] Ignoring URL query parameters; invoice terms come only from the API.', location.search);
    }
  }, [location.search]);

  if (!validId || !token) {
    return (
      <div className="ubay-card ubay-stack" role="alert">
        <h1>{tr(API_ERROR_COPY.UNAUTHORIZED.heading)}</h1>
        <p>{tr(API_ERROR_COPY.UNAUTHORIZED.body)}{tr(" Nothing was sent.")}</p>
        <p className="ubay-meta">{tr("Code: ")}{validId ? 'UNAUTHORIZED' : 'INVOICE_NOT_FOUND'}</p>
      </div>
    );
  }
  return <PayFlow invoiceId={invoiceId} token={token} />;
}

const STEP_LABEL: Record<FlowStep, string> = {
  attempt: 'Preparing payment…',
  estimate: 'Preparing payment…',
  sponsor: 'Waiting for signature…',
  sign: 'Waiting for signature…',
  record: 'Sending…',
  submit: 'Sending…',
  done: 'Sending…',
};

function PayFlow({ invoiceId, token }: { invoiceId: string; token: string }) {
  useLocale();
  const { buyer, config, signer } = useWallet();
  const network = useNetwork();
  const balances = useBalances();
  const navigate = useNavigate();
  const flow = usePaymentFlow(invoiceId, token);

  const balanceIsMock = !!balances.data?.mockReason;
  const checks = useMemo(
    () =>
      flow.invoice && buyer
        ? checkInvoice(flow.invoice, config, buyer.address, {
            balance: balanceIsMock ? null : (balances.data?.demoUsd ?? null),
            connectedChainId: network.status === 'wrong' ? network.chainId : null,
          })
        : null,
    [flow.invoice, buyer, config, balances.data, balanceIsMock, network.status, network.chainId],
  );

  // Status-change announcements (polite live region), not every poll.
  const liveText = flow.invoice ? VIEW_COPY[flow.view.view].heading : '';

  const backToMerchant = () => (window.history.length > 1 ? window.history.back() : navigate('/'));

  let content: ReactNode;
  if (flow.invoiceError) {
    const e = flow.invoiceError;
    const copy: ErrorCopy =
      e instanceof ApiError && (e.status === 401 || e.status === 403)
        ? API_ERROR_COPY.UNAUTHORIZED
        : e instanceof ApiError && e.status === 404
          ? API_ERROR_COPY.INVOICE_NOT_FOUND
          : API_ERROR_COPY.NETWORK_ERROR;
    content = (
      <div className="ubay-card ubay-stack" role="alert">
        <h1>{tr(copy.heading)}</h1>
        <p>{tr(copy.body)}</p>
        <p className="ubay-meta">{tr("Code: ")}{e instanceof ApiError ? tr(e.code) : 'NETWORK_ERROR'}</p>
        {copy.action === 'Try again' && (
          <button type="button" className="ubay-button ubay-button--primary ubay-button--block" onClick={() => window.location.reload()}>{tr("Try again")}</button>
        )}
      </div>
    );
  } else if (!flow.invoice || !buyer || !checks) {
    content = (
      <div className="ubay-card" aria-busy="true">
        <p className="ubay-muted">{tr("Loading invoice…")}</p>
      </div>
    );
  } else if (flow.view.view === 'review') {
    content = (
      <ReviewScreen
        invoice={flow.invoice}
        config={config}
        smartAccount={buyer.address}
        checks={checks}
        balance={balances.data?.demoUsd ?? null}
        balanceIsMock={balanceIsMock}
        serverOffsetMs={flow.serverOffsetMs}
        busy={flow.busy || flow.view.attemptUnresolved && flow.attempt?.state !== 'CREATED'}
        canSign={flow.view.canSign && network.status !== 'wrong'}
        stepLabel={flow.step ? STEP_LABEL[flow.step] : null}
        onPay={() => void flow.pay()}
        onCancel={backToMerchant}
        onExpire={() => flow.setExpiredLocally(true)}
      />
    );
  } else {
    content = (
      <StatusScreen
        view={flow.view.view}
        invoice={flow.invoice}
        status={flow.status}
        userOpHash={flow.attempt?.userOpHash}
        config={config}
        signerAddress={signer.account.address}
        newBalance={balanceIsMock ? null : (balances.data?.demoUsd ?? null)}
        sponsorErrorCode={flow.sponsorErrorCode}
        canTryAgain={flow.view.canTryAgain}
        busy={flow.busy}
        onTryAgain={() => void flow.tryAgain()}
        onBackToMerchant={backToMerchant}
        onBackToWallet={() => navigate('/')}
      />
    );
  }

  return (
    <div className="ubay-stack">
      <div className="ubay-visually-hidden" aria-live="polite" data-testid="pay-live">
        {tr(liveText)}
      </div>
      {flow.flowError && (
        <div className="ubay-alert ubay-alert--danger" role="alert">{tr("Something went wrong: ")}{tr(flow.flowError)}{tr(". If you already signed, we will keep checking – do not pay again.")}</div>
      )}
      {tr(content)}
    </div>
  );
}
