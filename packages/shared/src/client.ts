/**
 * Typed fetch client for the Ubay API (services/api or packages/mock-api).
 * - Sends `Idempotency-Key` on every POST/PATCH (generated unless the caller passes one; reuse it to retry safely).
 * - Validates every response with the zod schemas in ./schemas.ts.
 * - Throws `UbayApiError` for non-2xx responses (parsed error envelope), network errors and invalid responses.
 */
import type { z } from 'zod';
import { type ApiErrorCode, type ClientErrorCode } from './errors.js';
import {
  AttemptSchema,
  CreateInvoiceResponseSchema,
  ErrorEnvelopeSchema,
  HealthResponseSchema,
  InvoiceSchema,
  InvoiceStatusSchema,
  MerchantInvoiceDetailSchema,
  MerchantInvoiceListResponseSchema,
  SponsorResponseSchema,
  SubmitAttemptResponseSchema,
  type Attempt,
  type CreateInvoiceRequest,
  type CreateInvoiceResponse,
  type HealthResponse,
  type Invoice,
  type InvoiceStatus,
  type MerchantInvoiceDetail,
  type MerchantInvoiceListQuery,
  type MerchantInvoiceListResponse,
  type PatchAttemptRequest,
  type SponsorRequest,
  type SponsorResponse,
  type StartAttemptRequest,
  type SubmitAttemptResponse,
} from './schemas.js';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Bearer token: the merchant API key or the buyer's checkout token. A function is evaluated per request. */
export type UbayAuth = string | (() => string | undefined | null) | undefined | null;

export interface UbayClientOptions {
  baseUrl: string;
  auth?: UbayAuth;
  fetch?: FetchLike;
  /** Extra headers on every request (e.g. `X-Mock-Scenario` for packages/mock-api). */
  headers?: Record<string, string>;
  /** Idempotency key generator. Default: crypto.randomUUID(). */
  newIdempotencyKey?: () => string;
}

export interface RequestOptions {
  /** Pass the SAME key when retrying a POST/PATCH after a timeout, so the server replays the stored response. */
  idempotencyKey?: string;
  signal?: AbortSignal;
  headers?: Record<string, string>;
  /** Override the client-level auth for this call. */
  auth?: UbayAuth;
}

export class UbayApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode | ClientErrorCode;
  readonly details: Record<string, unknown> | undefined;
  readonly body: unknown;
  constructor(args: {
    status: number;
    code: ApiErrorCode | ClientErrorCode;
    message: string;
    details?: Record<string, unknown> | undefined;
    body?: unknown;
    cause?: unknown;
  }) {
    super(args.message, args.cause !== undefined ? { cause: args.cause } : undefined);
    this.name = 'UbayApiError';
    this.status = args.status;
    this.code = args.code;
    this.details = args.details;
    this.body = args.body;
  }
}

export function isUbayApiError(e: unknown): e is UbayApiError {
  return e instanceof UbayApiError;
}

export type StatusResult =
  | { notModified: true; etag: string | null }
  | { notModified: false; etag: string | null; status: InvoiceStatus };

export interface StartAttemptResult {
  attempt: Attempt;
  /** true when the server returned an existing unresolved attempt (HTTP 200 + `Attempt-Resumed: true`). */
  resumed: boolean;
}

export interface UbayClient {
  // merchant
  createInvoice(body: CreateInvoiceRequest, opts?: RequestOptions): Promise<CreateInvoiceResponse>;
  listMerchantInvoices(query?: MerchantInvoiceListQuery, opts?: RequestOptions): Promise<MerchantInvoiceListResponse>;
  getMerchantInvoice(id: string, opts?: RequestOptions): Promise<MerchantInvoiceDetail>;
  // buyer or merchant
  getInvoice(id: string, opts?: RequestOptions): Promise<Invoice>;
  // buyer
  getInvoiceStatus(id: string, q?: { etag?: string | null; waitSeconds?: number }, opts?: RequestOptions): Promise<StatusResult>;
  startAttempt(invoiceId: string, body: StartAttemptRequest, opts?: RequestOptions): Promise<StartAttemptResult>;
  getAttempt(id: string, opts?: RequestOptions): Promise<Attempt>;
  patchAttempt(id: string, body: PatchAttemptRequest, opts?: RequestOptions): Promise<Attempt>;
  submitAttempt(id: string, opts?: RequestOptions): Promise<SubmitAttemptResponse>;
  sponsor(body: SponsorRequest, opts?: RequestOptions): Promise<SponsorResponse>;
  // ops
  health(opts?: RequestOptions): Promise<HealthResponse>;
}

type Method = 'GET' | 'POST' | 'PATCH';

interface RawResult {
  status: number;
  headers: Headers;
  json: unknown;
}

function defaultKey(): string {
  return globalThis.crypto.randomUUID();
}

function resolveAuth(a: UbayAuth): string | undefined {
  const v = typeof a === 'function' ? a() : a;
  return v ?? undefined;
}

export function createUbayClient(options: UbayClientOptions): UbayClient {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const doFetch: FetchLike = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const newKey = options.newIdempotencyKey ?? defaultKey;

  async function raw(
    method: Method,
    path: string,
    body: unknown,
    opts: RequestOptions | undefined,
    okStatuses: readonly number[],
    extraHeaders: Record<string, string> = {},
  ): Promise<RawResult> {
    const headers: Record<string, string> = { accept: 'application/json', ...options.headers, ...extraHeaders, ...opts?.headers };
    const token = resolveAuth(opts?.auth !== undefined ? opts.auth : options.auth);
    if (token) headers.authorization = `Bearer ${token}`;
    if (method !== 'GET') {
      headers['idempotency-key'] = opts?.idempotencyKey ?? newKey();
      headers['content-type'] = 'application/json';
    }
    let res: Response;
    try {
      res = await doFetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
        signal: opts?.signal,
      });
    } catch (cause) {
      throw new UbayApiError({ status: 0, code: 'NETWORK_ERROR', message: `Network error calling ${method} ${path}`, cause });
    }
    let json: unknown = undefined;
    if (res.status !== 304 && res.status !== 204) {
      const text = await res.text();
      if (text.length > 0) {
        try {
          json = JSON.parse(text);
        } catch (cause) {
          throw new UbayApiError({ status: res.status, code: 'INVALID_RESPONSE', message: `Non-JSON response from ${method} ${path}`, body: text, cause });
        }
      }
    }
    if (!okStatuses.includes(res.status)) {
      const env = ErrorEnvelopeSchema.safeParse(json);
      if (env.success) {
        throw new UbayApiError({
          status: res.status,
          code: env.data.error.code,
          message: env.data.error.message,
          details: env.data.error.details,
          body: json,
        });
      }
      throw new UbayApiError({ status: res.status, code: 'INVALID_RESPONSE', message: `Unexpected HTTP ${res.status} from ${method} ${path}`, body: json });
    }
    return { status: res.status, headers: res.headers, json };
  }

  function parse<S extends z.ZodType>(schema: S, r: RawResult, what: string): z.output<S> {
    const out = schema.safeParse(r.json);
    if (!out.success) {
      throw new UbayApiError({
        status: r.status,
        code: 'INVALID_RESPONSE',
        message: `Response of ${what} does not match the @ubay/shared schema: ${out.error.message}`,
        body: r.json,
      });
    }
    return out.data;
  }

  const enc = encodeURIComponent;

  return {
    async createInvoice(body, opts) {
      const r = await raw('POST', '/invoices', body, opts, [201, 200]);
      return parse(CreateInvoiceResponseSchema, r, 'POST /invoices');
    },
    async listMerchantInvoices(query, opts) {
      const qs = new URLSearchParams();
      if (query?.state) qs.set('state', query.state);
      if (query?.limit !== undefined) qs.set('limit', String(query.limit));
      if (query?.cursor) qs.set('cursor', query.cursor);
      const s = qs.toString();
      const r = await raw('GET', `/merchant/invoices${s ? `?${s}` : ''}`, undefined, opts, [200]);
      return parse(MerchantInvoiceListResponseSchema, r, 'GET /merchant/invoices');
    },
    async getMerchantInvoice(id, opts) {
      const r = await raw('GET', `/merchant/invoices/${enc(id)}`, undefined, opts, [200]);
      return parse(MerchantInvoiceDetailSchema, r, 'GET /merchant/invoices/:id');
    },
    async getInvoice(id, opts) {
      const r = await raw('GET', `/invoices/${enc(id)}`, undefined, opts, [200]);
      return parse(InvoiceSchema, r, 'GET /invoices/:id');
    },
    async getInvoiceStatus(id, q, opts) {
      const qs = q?.waitSeconds !== undefined ? `?waitSeconds=${q.waitSeconds}` : '';
      const extra: Record<string, string> = q?.etag ? { 'if-none-match': q.etag } : {};
      const r = await raw('GET', `/invoices/${enc(id)}/status${qs}`, undefined, opts, [200, 304], extra);
      const etag = r.headers.get('etag');
      if (r.status === 304) return { notModified: true, etag: etag ?? q?.etag ?? null };
      return { notModified: false, etag, status: parse(InvoiceStatusSchema, r, 'GET /invoices/:id/status') };
    },
    async startAttempt(invoiceId, body, opts) {
      const r = await raw('POST', `/invoices/${enc(invoiceId)}/attempts`, body, opts, [200, 201]);
      const attempt = parse(AttemptSchema, r, 'POST /invoices/:id/attempts');
      const resumed = r.status === 200 || r.headers.get('attempt-resumed') === 'true';
      return { attempt, resumed };
    },
    async getAttempt(id, opts) {
      const r = await raw('GET', `/attempts/${enc(id)}`, undefined, opts, [200]);
      return parse(AttemptSchema, r, 'GET /attempts/:id');
    },
    async patchAttempt(id, body, opts) {
      const r = await raw('PATCH', `/attempts/${enc(id)}`, body, opts, [200]);
      return parse(AttemptSchema, r, 'PATCH /attempts/:id');
    },
    async submitAttempt(id, opts) {
      const r = await raw('POST', `/attempts/${enc(id)}/submit`, {}, opts, [202, 200]);
      return parse(SubmitAttemptResponseSchema, r, 'POST /attempts/:id/submit');
    },
    async sponsor(body, opts) {
      const r = await raw('POST', '/sponsor', body, opts, [200]);
      return parse(SponsorResponseSchema, r, 'POST /sponsor');
    },
    async health(opts) {
      const r = await raw('GET', '/health', undefined, opts, [200, 503]);
      return parse(HealthResponseSchema, r, 'GET /health');
    },
  };
}
