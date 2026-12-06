/**
 * Buyer-side API adapter on top of @ubay/shared's typed client (zod-validated responses).
 * The checkout token is sent as a Bearer token on buyer routes. The test signer key is never sent.
 */
import {
  createUbayClient,
  UbayApiError,
  type Attempt,
  type FetchLike,
  type Invoice,
  type InvoiceStatus,
  type SignedUserOperation,
  type SponsorMode,
  type SponsorResponse,
  type SubmitAttemptResponse,
  type UnsignedUserOperation,
} from '@ubay/shared';

export { UbayApiError as ApiError };
export type UserOpJson = UnsignedUserOperation;

export interface ApiClientOptions {
  baseUrl: string;
  checkoutToken: string;
  fetch?: FetchLike;
  /** Extra headers (e.g. X-Mock-Scenario in dev). */
  headers?: Record<string, string>;
}

export interface SponsorCall {
  invoiceId: string;
  attemptId: string;
  mode: SponsorMode;
  entryPoint: `0x${string}`;
  chainId: number;
  userOperation: UserOpJson;
}

export interface WalletApi {
  getInvoice(id: string): Promise<Invoice>;
  /** Poll payload; sends If-None-Match and returns the cached payload on 304. */
  getStatus(id: string): Promise<InvoiceStatus>;
  /** Start OR resume (idempotent server-side: returns the unresolved attempt if there is one). */
  startOrResumeAttempt(id: string, body: { sender: `0x${string}`; chainId: number }): Promise<Attempt>;
  sponsor(body: SponsorCall): Promise<SponsorResponse>;
  recordSigned(attemptId: string, body: { userOp: SignedUserOperation; userOpHash: `0x${string}` }): Promise<Attempt>;
  submit(attemptId: string): Promise<SubmitAttemptResponse>;
}

export function createApiClient(opts: ApiClientOptions): WalletApi {
  const c = createUbayClient({
    baseUrl: opts.baseUrl,
    auth: opts.checkoutToken,
    fetch: opts.fetch,
    headers: opts.headers,
  });
  const cache = new Map<string, { etag: string | null; status: InvoiceStatus }>();
  return {
    getInvoice: (id) => c.getInvoice(id),
    async getStatus(id) {
      const prev = cache.get(id);
      const r = await c.getInvoiceStatus(id, { etag: prev?.etag ?? null });
      if (r.notModified) {
        if (prev) return prev.status;
        const again = await c.getInvoiceStatus(id);
        if (again.notModified) throw new UbayApiError({ status: 304, code: 'INVALID_RESPONSE', message: '304 without cache' });
        cache.set(id, { etag: again.etag, status: again.status });
        return again.status;
      }
      cache.set(id, { etag: r.etag, status: r.status });
      return r.status;
    },
    startOrResumeAttempt: async (id, body) => (await c.startAttempt(id, body)).attempt,
    sponsor: (body) => c.sponsor(body),
    recordSigned: (attemptId, body) => c.patchAttempt(attemptId, { event: 'signed', ...body }),
    submit: (attemptId) => c.submitAttempt(attemptId),
  };
}

export type ApiClient = WalletApi;
