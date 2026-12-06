/**
 * Payment orchestration (section 03 §4, fixed order):
 *   POST /invoices/:id/attempts → POST /sponsor → sign locally → PATCH {event:"signed"} → POST /submit
 * then the UI polls GET /invoices/:id/status. Dependencies are injected so this is unit-testable.
 *
 * - `signAndPay` is only ever called from an explicit user tap.
 * - `resumeSubmit` re-submits a SIGNED attempt (server relays the SAME stored op); it never signs.
 * - There is no code path that signs or submits without Ubay paymaster data.
 */
import { getAddress, type Address, type Hex } from 'viem';
import { ApiError, type ApiClient, type UserOpJson } from '../../api/client';
import type { Attempt } from '@ubay/shared';
import type { InvoiceTerms, SignedPaymentOp, SponsorFields, SponsorMode } from '../../account/smartAccount';
import { assertSponsored } from '../../account/smartAccount';

export class SponsorshipError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = 'SponsorshipError';
  }
}

export interface FlowDeps {
  api: Pick<ApiClient, 'startOrResumeAttempt' | 'sponsor' | 'recordSigned' | 'submit'>;
  invoiceId: string;
  sender: Address;
  chainId: number;
  entryPoint: Address;
  terms: InvoiceTerms;
  /** Builds + signs the op locally; must call `sponsor` and refuse without paymaster data. */
  buildSigned: (terms: InvoiceTerms, sponsor: (op: UserOpJson, mode: SponsorMode) => Promise<SponsorFields>) => Promise<SignedPaymentOp>;
  onStep?: (step: FlowStep, attempt?: Attempt) => void;
}

export type FlowStep = 'attempt' | 'estimate' | 'sponsor' | 'sign' | 'record' | 'submit' | 'done';

function toBig(v: string | null | undefined): bigint | undefined {
  return v == null ? undefined : BigInt(v);
}

function sponsorFn(deps: FlowDeps, attemptId: string) {
  return async (op: UserOpJson, mode: SponsorMode): Promise<SponsorFields> => {
    deps.onStep?.(mode === 'final' ? 'sponsor' : 'estimate');
    try {
      const r = await deps.api.sponsor({
        invoiceId: deps.invoiceId,
        attemptId,
        mode,
        entryPoint: deps.entryPoint,
        chainId: deps.chainId,
        userOperation: op,
      });
      const fields: SponsorFields = {
        paymaster: getAddress(r.paymaster),
        paymasterData: r.paymasterData as Hex,
        paymasterVerificationGasLimit: toBig(r.paymasterVerificationGasLimit),
        paymasterPostOpGasLimit: toBig(r.paymasterPostOpGasLimit),
      };
      assertSponsored(fields);
      return fields;
    } catch (err) {
      if (err instanceof ApiError && err.code.startsWith('SPONSOR_')) throw new SponsorshipError(err.code, err.message);
      if (err instanceof ApiError && (err.status === 0 || err.status >= 500))
        throw new SponsorshipError('SPONSOR_UNAVAILABLE', err.message);
      throw err;
    }
  };
}

/**
 * Explicit user action ("Sign & Pay" / "Try again"). Starts or resumes the attempt and continues
 * from its state: CREATED → sponsor+sign+record+submit, SIGNED → submit, later → nothing (poll).
 */
export async function signAndPay(deps: FlowDeps): Promise<Attempt> {
  deps.onStep?.('attempt');
  const attempt = await deps.api.startOrResumeAttempt(deps.invoiceId, { sender: deps.sender, chainId: deps.chainId });
  deps.onStep?.('attempt', attempt);

  if (attempt.state === 'CREATED') {
    const signed = await deps.buildSigned(deps.terms, sponsorFn(deps, attempt.id));
    deps.onStep?.('sign');
    // Defence in depth: never record/submit an unsponsored op, whatever buildSigned did.
    assertSponsored(signed.userOp);
    deps.onStep?.('record');
    const recorded = await deps.api.recordSigned(attempt.id, { userOp: signed.userOpJson, userOpHash: signed.userOpHash });
    await submitSigned(deps.api, recorded.id, deps.onStep);
    return { ...recorded, state: 'SUBMITTED' };
  }
  if (attempt.state === 'SIGNED') {
    await submitSigned(deps.api, attempt.id, deps.onStep);
    return { ...attempt, state: 'SUBMITTED' };
  }
  deps.onStep?.('done', attempt);
  return attempt;
}

async function submitSigned(api: FlowDeps['api'], attemptId: string, onStep?: FlowDeps['onStep']) {
  onStep?.('submit');
  try {
    await api.submit(attemptId);
  } catch (err) {
    if (err instanceof ApiError && err.code === 'SPONSORSHIP_REJECTED') {
      throw new SponsorshipError('SPONSORSHIP_REJECTED', err.message);
    }
    // Timeouts / network errors: the attempt stays SIGNED/SUBMITTED server-side; the UI keeps polling.
    if (err instanceof ApiError && (err.status === 0 || err.status >= 500)) return;
    throw err;
  }
  onStep?.('done');
}

/** Reload recovery for a SIGNED attempt: ask the server to relay the SAME stored signed op. */
export async function resumeSubmit(api: FlowDeps['api'], attemptId: string): Promise<void> {
  await submitSigned(api, attemptId);
}
