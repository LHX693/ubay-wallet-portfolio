import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getAddress } from 'viem';
import { ApiError, createApiClient, type ApiClient } from '../../api/client';
import type { Attempt, AttemptState, Invoice, InvoiceStatus } from '@ubay/shared';
import { useWallet } from '../../wallet/WalletProvider';
import { buildSignedPaymentOp } from '../../account/smartAccount';
import { createBundlerEstimator } from '../../account/bundler';
import { derivePayView, resumeAction, type ViewResult } from './paymentView';
import { resumeSubmit, signAndPay, SponsorshipError, type FlowStep } from './paymentFlow';

const TERMINAL = new Set(['PAID', 'NEEDS_REVIEW', 'EXPIRED']);
const sponsorKey = (attemptId: string) => `ubay.sponsorError.${attemptId}`;

function readSponsorCode(attemptId: string | undefined): string | null {
  if (!attemptId) return null;
  try {
    return sessionStorage.getItem(sponsorKey(attemptId));
  } catch {
    return null;
  }
}

export interface PaymentFlow {
  api: ApiClient;
  invoice: Invoice | undefined;
  invoiceError: unknown;
  status: InvoiceStatus | undefined;
  attempt: { id: string; state: AttemptState; userOpHash?: string | null; sponsorDenyCode?: string | null; txHash?: string | null } | null;
  view: ViewResult;
  step: FlowStep | null;
  busy: boolean;
  sponsorErrorCode: string | null;
  flowError: string | null;
  /** serverNow - deviceNow, in ms (countdown uses server time). */
  serverOffsetMs: number;
  expiresAt: number | null;
  pay: () => Promise<void>;
  tryAgain: () => Promise<void>;
  setExpiredLocally: (v: boolean) => void;
}

export function usePaymentFlow(invoiceId: string, checkoutToken: string, apiOverride?: ApiClient): PaymentFlow {
  const { config, buyer } = useWallet();
  const qc = useQueryClient();
  const api = useMemo(
    () => apiOverride ?? createApiClient({ baseUrl: config.apiUrl, checkoutToken }),
    [apiOverride, config.apiUrl, checkoutToken],
  );

  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false); // double-click guard within one render
  const [step, setStep] = useState<FlowStep | null>(null);
  const [localAttempt, setLocalAttempt] = useState<Attempt | null>(null);
  const [sponsorErrorCode, setSponsorErrorCode] = useState<string | null>(null);
  const [flowError, setFlowError] = useState<string | null>(null);
  const [expiredLocally, setExpiredLocally] = useState(false);
  /** "Try again" was tapped: show the Review screen again; signing needs a fresh Sign & Pay tap. */
  const [retryReview, setRetryReview] = useState(false);
  const pollCount = useRef(0);

  const invoiceQ = useQuery({
    queryKey: ['invoice', invoiceId, checkoutToken],
    queryFn: async () => {
      const inv = await api.getInvoice(invoiceId);
      setServerOffsetMs(inv.serverNow * 1000 - Date.now());
      return inv;
    },
    retry: (n, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && n < 2,
  });

  const statusQ = useQuery({
    queryKey: ['status', invoiceId, checkoutToken],
    enabled: invoiceQ.isSuccess,
    queryFn: async () => {
      pollCount.current += 1;
      const s = await api.getStatus(invoiceId);
      setServerOffsetMs(s.serverNow * 1000 - Date.now());
      return s;
    },
    refetchInterval: (q) => {
      const s = q.state.data;
      if (s && TERMINAL.has(s.state)) return false;
      // 3 s, backing off to 10 s (section 03 §4)
      return pollCount.current < 20 ? 3_000 : 10_000;
    },
  });

  const invoice = invoiceQ.data;
  const status = statusQ.data;
  const invoiceState = status?.state ?? invoice?.state ?? 'AWAITING_PAYMENT';
  const serverAttempt = status?.attempt ?? invoice?.attempt ?? null;
  // Prefer the server's view; local attempt only fills the gap until the next poll.
  // Server is authoritative; a just-created local attempt fills the gap until the next poll sees it.
  const attempt = localAttempt && serverAttempt?.id !== localAttempt.id ? localAttempt : serverAttempt;

  const storedCode = sponsorErrorCode ?? attempt?.sponsorDenyCode ?? readSponsorCode(attempt?.id);
  const derived = derivePayView({
    invoiceState,
    attemptState: attempt?.state ?? null,
    sponsorErrorCode: storedCode,
    expiredLocally,
    busy,
  });
  const view: ViewResult =
    retryReview && derived.canTryAgain ? { ...derived, view: 'review', canSign: true, canTryAgain: false } : derived;

  const refresh = useCallback(async () => {
    pollCount.current = 0;
    await qc.invalidateQueries({ queryKey: ['status', invoiceId] });
  }, [qc, invoiceId]);

  const run = useCallback(
    async (kind: 'pay' | 'retry') => {
      if (lock.current || !invoice || !buyer) return;
      lock.current = true;
      setBusy(true);
      setFlowError(null);
      setRetryReview(false);
      const prevCode = sponsorErrorCode;
      setSponsorErrorCode(null);
      let currentAttemptId: string | null = null;
      try {
        const onChain = buyer.addressSource === 'chain';
        const result = await signAndPay({
          api,
          invoiceId,
          sender: buyer.address,
          chainId: config.chainId,
          entryPoint: config.entryPoint.address,
          terms: {
            token: config.token.address ?? getAddress(invoice.token.address),
            receivingAddress: getAddress(invoice.receivingAddress),
            amount: BigInt(invoice.amount),
          },
          buildSigned: (terms, sponsor) =>
            buildSignedPaymentOp(terms, {
              account: buyer.account,
              owner: buyer.owner,
              cfg: config,
              publicClient: buyer.publicClient,
              onChain,
              bundler: onChain ? createBundlerEstimator(config.bundlerUrl, config.entryPoint.address) : null,
              sponsor,
            }),
          onStep: (s, a) => {
            setStep(s);
            if (a) {
              currentAttemptId = a.id;
              setLocalAttempt(a);
              try {
                if (kind === 'retry' && prevCode) sessionStorage.removeItem(sponsorKey(a.id));
              } catch {
                /* ignore */
              }
            }
          },
        });
        setLocalAttempt(result);
      } catch (err) {
        if (err instanceof SponsorshipError) {
          setSponsorErrorCode(err.code);
          const id = currentAttemptId;
          if (id) {
            try {
              sessionStorage.setItem(sponsorKey(id), err.code);
            } catch {
              /* ignore */
            }
          }
        } else if (err instanceof ApiError) {
          setFlowError(`${err.message} (${err.code})`);
        } else {
          setFlowError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        setStep(null);
        setBusy(false);
        lock.current = false;
        await refresh();
      }
    },
    [api, buyer, config, invoice, invoiceId, refresh, sponsorErrorCode],
  );

  // Resume on reload: SIGNED → ask server to relay the same signed op; never re-sign.
  const resumed = useRef<string | null>(null);
  useEffect(() => {
    if (!status || !attempt || busy) return;
    const action = resumeAction(status.state, attempt.state);
    if (action === 'submit' && resumed.current !== attempt.id) {
      resumed.current = attempt.id;
      lock.current = true;
      setBusy(true);
      resumeSubmit(api, attempt.id)
        .catch((err: unknown) => {
          if (err instanceof SponsorshipError) setSponsorErrorCode(err.code);
          else setFlowError(err instanceof Error ? err.message : String(err));
        })
        .finally(() => {
          lock.current = false;
          setBusy(false);
          void refresh();
        });
    }
  }, [api, attempt, busy, refresh, status]);

  return {
    api,
    invoice,
    invoiceError: invoiceQ.error,
    status,
    attempt: attempt ?? null,
    view,
    step,
    busy,
    sponsorErrorCode: storedCode,
    flowError,
    serverOffsetMs,
    expiresAt: status?.expiresAt ?? invoice?.expiresAt ?? null,
    pay: () => run(retryReview ? 'retry' : 'pay'),
    tryAgain: async () => {
      setRetryReview(true);
    },
    setExpiredLocally,
  };
}
