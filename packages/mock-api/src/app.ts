import cors from '@fastify/cors';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  type Address,
  AddressSchema,
  AttemptSchema,
  BaseUnitsSchema,
  CreateInvoiceRequestSchema,
  CreateInvoiceResponseSchema,
  HealthResponseSchema,
  InvoiceSchema,
  InvoiceStatusQuerySchema,
  InvoiceStatusSchema,
  MerchantInvoiceDetailSchema,
  MerchantInvoiceListQuerySchema,
  MerchantInvoiceListResponseSchema,
  PatchAttemptRequestSchema,
  SponsorRequestSchema,
  SponsorResponseSchema,
  StartAttemptRequestSchema,
  SubmitAttemptResponseSchema,
  InvoiceIdSchema,
  VerifiedTransferSchema,
  type ErrorEnvelope,
} from '@ubay/shared';
import { MockScenario, isMockScenario, parseMockScenario } from './scenarios.js';
import { HttpError, MOCK_MERCHANT_ID, MockStore, canonicalHash, type MockStoreOptions } from './store.js';
import { BUNDLER_PROXY_METHODS, ChainPoller, createAltoRelay, createSimPaymaster, rpc, type ChainModeConfig } from './chain.js';
import { SEED_NAMES, seedDemo, type SeedName, type SeededInvoice } from './seed.js';

export interface BuildAppOptions extends MockStoreOptions {
  corsOrigins: string[];
  /** Mine a block every `blockMs` ms (0 = only via POST /__mock/mine). */
  blockMs: number;
  logger?: boolean;
  /** MOCK_CHAIN=sim: real anvil + Alto + paymaster signer instead of the timer-driven fake chain. */
  chain?: ChainModeConfig | undefined;
  /** MOCK_SEED: pre-fill the store at startup ("demo" = a week of Demo Shop history). Timer mode only. */
  seed?: SeedName | undefined;
  /** Buyer of the seeded invoices (the wallet's demo account); default a fixed placeholder. */
  seedBuyer?: Address | undefined;
}

type Principal = { kind: 'merchant'; scope: string } | { kind: 'buyer'; invoiceId: string; scope: string } | { kind: 'none' };

interface IdemEntry {
  requestHash: string;
  status: 'IN_PROGRESS' | 'DONE';
  responseCode?: number;
  responseBody?: string;
  headers?: Record<string, string>;
}

declare module 'fastify' {
  interface FastifyRequest {
    principal: Principal;
    idemKey: string | null;
  }
}

const REPLAYED_HEADERS = ['attempt-resumed', 'etag'];

function errorBody(code: ErrorEnvelope['error']['code'], message: string, details?: Record<string, unknown>): ErrorEnvelope {
  return { error: { code, message, ...(details ? { details } : {}) } };
}

function bearer(req: FastifyRequest): string | null {
  const h = req.headers.authorization;
  if (!h) return null;
  const m = /^Bearer\s+(.+)$/i.exec(h);
  return m?.[1]?.trim() ?? null;
}

function scenarioHeader(req: FastifyRequest): MockScenario | undefined {
  const raw = req.headers['x-mock-scenario'];
  if (raw === undefined || raw === '') return undefined;
  const v = Array.isArray(raw) ? raw[0] : raw;
  if (!isMockScenario(v)) {
    throw new HttpError(400, 'VALIDATION_FAILED', `Unknown X-Mock-Scenario ${JSON.stringify(v)}`, { allowed: [...MockScenario] });
  }
  return v;
}

function parseOr400<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const r = schema.safeParse(value);
  if (!r.success) {
    throw new HttpError(400, 'VALIDATION_FAILED', 'Request validation failed', {
      issues: r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }
  return r.data;
}

/** Validate every response against the @ubay/shared schema before sending: the mock must never drift from the contract. */
function send<S extends z.ZodType>(reply: FastifyReply, status: number, schema: S, data: z.input<S>): FastifyReply {
  const out = schema.parse(data);
  return reply.code(status).send(out);
}

export interface MockApp {
  app: FastifyInstance;
  store: MockStore;
  poller: ChainPoller | null;
  /** Invoices created by the startup seed (empty without MOCK_SEED). */
  seeded: SeededInvoice[];
}

export async function buildApp(opts: BuildAppOptions): Promise<MockApp> {
  if (opts.seed && opts.chain) throw new Error('MOCK_SEED is timer-mode only: chain-mode invoices must be real on-chain');
  let storeOpts: MockStoreOptions = opts;
  if (opts.chain) {
    const c = opts.chain;
    storeOpts = {
      ...opts,
      mode: 'chain',
      chainId: 31337,
      entryPoint: c.entryPoint,
      tokenAddress: c.token,
      paymasterAddress: c.paymaster,
      confirmations: c.confirmations,
      paymasterProvider: await createSimPaymaster(c),
      bundlerRelay: createAltoRelay(c.bundlerUrl),
    };
  }
  const store = new MockStore(storeOpts);
  const seeded = opts.seed === 'demo' ? await seedDemo(store, { buyer: opts.seedBuyer }) : [];
  const poller = opts.chain ? new ChainPoller(store, opts.chain) : null;
  const app = Fastify({ logger: opts.logger ?? false });
  const idem = new Map<string, IdemEntry>();

  await app.register(cors, {
    origin: opts.corsOrigins,
    methods: ['GET', 'POST', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['authorization', 'content-type', 'idempotency-key', 'if-none-match', 'x-mock-scenario', 'x-request-id'],
    exposedHeaders: ['etag', 'attempt-resumed', 'idempotency-replayed'],
    maxAge: 600,
  });

  // Accept empty JSON bodies (e.g. POST /attempts/:id/submit without a body).
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
    const text = typeof body === 'string' ? body : body.toString('utf8');
    if (text.trim() === '') return done(null, {});
    try {
      done(null, JSON.parse(text));
    } catch {
      done(new HttpError(400, 'VALIDATION_FAILED', 'Body is not valid JSON'), undefined);
    }
  });

  app.decorateRequest('principal', null as never);
  app.decorateRequest('idemKey', null);

  let timer: NodeJS.Timeout | null = null;
  if (poller) poller.start();
  else if (opts.blockMs > 0) {
    timer = setInterval(() => store.mine(1), opts.blockMs);
    timer.unref();
  }
  app.addHook('onClose', async () => {
    if (timer) clearInterval(timer);
    poller?.stop();
  });

  // ---- auth + idempotency ---------------------------------------------------
  app.addHook('preHandler', async (req, reply) => {
    const token = bearer(req);
    if (token && token === opts.merchantApiKey) req.principal = { kind: 'merchant', scope: `merchant:${MOCK_MERCHANT_ID}` };
    else if (token && store.invoiceIdForToken(token)) {
      const invoiceId = store.invoiceIdForToken(token)!;
      req.principal = { kind: 'buyer', invoiceId, scope: `checkout:${invoiceId}` };
    } else req.principal = { kind: 'none' };

    const url = req.url.split('?')[0] ?? '';
    if ((req.method !== 'POST' && req.method !== 'PATCH') || url.startsWith('/__mock') || url.startsWith('/webhooks') || url === '/bundler') return;
    if (req.principal.kind === 'none') return; // route returns 401
    const keyHeader = req.headers['idempotency-key'];
    const key = Array.isArray(keyHeader) ? keyHeader[0] : keyHeader;
    if (!key) {
      return reply.code(400).send(errorBody('IDEMPOTENCY_KEY_REQUIRED', 'POST and PATCH require an Idempotency-Key header'));
    }
    const mapKey = `${req.principal.scope}|${key}`;
    const requestHash = canonicalHash({ m: req.method, p: url, b: req.body ?? {} });
    const existing = idem.get(mapKey);
    if (existing) {
      if (existing.requestHash !== requestHash) {
        return reply.code(422).send(errorBody('IDEMPOTENCY_KEY_REUSED', 'Idempotency-Key was already used with a different request'));
      }
      if (existing.status === 'IN_PROGRESS') {
        return reply.code(409).send(errorBody('IDEMPOTENCY_IN_PROGRESS', 'A request with this Idempotency-Key is still in progress'));
      }
      reply.headers({ ...existing.headers, 'idempotency-replayed': 'true', 'content-type': 'application/json; charset=utf-8' });
      return reply.code(existing.responseCode ?? 200).send(existing.responseBody);
    }
    idem.set(mapKey, { requestHash, status: 'IN_PROGRESS' });
    req.idemKey = mapKey;
  });

  app.addHook('onSend', async (req, reply, payload) => {
    if (!req.idemKey) return payload;
    const entry = idem.get(req.idemKey);
    if (!entry || entry.status !== 'IN_PROGRESS') return payload;
    // 5xx responses are not stored, so a retry with the same key re-executes (e.g. SPONSOR_UNAVAILABLE).
    if (reply.statusCode >= 500) {
      idem.delete(req.idemKey);
      return payload;
    }
    const headers: Record<string, string> = {};
    for (const h of REPLAYED_HEADERS) {
      const v = reply.getHeader(h);
      if (typeof v === 'string') headers[h] = v;
    }
    idem.set(req.idemKey, {
      ...entry,
      status: 'DONE',
      responseCode: reply.statusCode,
      responseBody: typeof payload === 'string' ? payload : JSON.stringify(payload ?? null),
      headers,
    });
    return payload;
  });

  // ---- errors -----------------------------------------------------------------
  app.setErrorHandler((err, req, reply) => {
    if (req.idemKey && !(err instanceof HttpError && err.status < 500)) {
      // ensure a failed in-progress key does not block retries
      idem.delete(req.idemKey);
      req.idemKey = null;
    }
    if (err instanceof HttpError) {
      return reply.code(err.status).send(errorBody(err.code, err.message, err.details));
    }
    const e = err as { statusCode?: number; message?: string; code?: string };
    if (e.statusCode && e.statusCode < 500) {
      return reply.code(400).send(errorBody('VALIDATION_FAILED', e.message ?? 'Bad request', e.code ? { fastifyCode: e.code } : undefined));
    }
    req.log.error(err);
    return reply.code(500).send(errorBody('INTERNAL_ERROR', e.message ?? 'Internal error'));
  });

  app.setNotFoundHandler((req, reply) => {
    reply.code(404).send(errorBody('NOT_FOUND', `No route for ${req.method} ${req.url.split('?')[0]}`));
  });

  // ---- auth helpers -------------------------------------------------------------
  const requireMerchant = (req: FastifyRequest): void => {
    if (req.principal.kind === 'none') throw new HttpError(401, 'UNAUTHORIZED', 'Missing or invalid bearer token');
    if (req.principal.kind !== 'merchant') throw new HttpError(403, 'FORBIDDEN', 'Merchant API key required');
  };
  const requireBuyerOrMerchant = (req: FastifyRequest, invoiceId: string, buyerOnly = false): void => {
    const p = req.principal;
    if (p.kind === 'none') throw new HttpError(401, 'UNAUTHORIZED', 'Missing or invalid bearer token');
    if (p.kind === 'merchant') {
      if (buyerOnly) throw new HttpError(403, 'FORBIDDEN', 'Checkout token required');
      return;
    }
    if (p.invoiceId !== invoiceId) throw new HttpError(403, 'FORBIDDEN', 'Checkout token is not valid for this invoice');
  };

  const IdParams = z.object({ id: z.string() });

  // ---- ops ----------------------------------------------------------------------
  app.get('/health', async (_req, reply) => send(reply, 200, HealthResponseSchema, store.health()));
  app.get('/health/live', async () => ({ status: 'ok' }));

  // ---- merchant -------------------------------------------------------------------
  app.post('/invoices', async (req, reply) => {
    requireMerchant(req);
    const body = parseOr400(CreateInvoiceRequestSchema, req.body);
    const created = store.createInvoice(body, scenarioHeader(req) ?? store.defaultScenario);
    return send(reply, 201, CreateInvoiceResponseSchema, created);
  });

  app.get('/merchant/invoices', async (req, reply) => {
    requireMerchant(req);
    const q = parseOr400(MerchantInvoiceListQuerySchema, req.query);
    return send(reply, 200, MerchantInvoiceListResponseSchema, store.listInvoices(q));
  });

  app.get('/merchant/invoices/:id', async (req, reply) => {
    requireMerchant(req);
    const { id } = parseOr400(IdParams, req.params);
    return send(reply, 200, MerchantInvoiceDetailSchema, store.merchantDetail(id));
  });

  // ---- buyer / either ---------------------------------------------------------------
  app.get('/invoices/:id', async (req, reply) => {
    const { id } = parseOr400(IdParams, req.params);
    requireBuyerOrMerchant(req, id);
    return send(reply, 200, InvoiceSchema, store.getInvoice(id));
  });

  app.get('/invoices/:id/status', async (req, reply) => {
    const { id } = parseOr400(IdParams, req.params);
    requireBuyerOrMerchant(req, id);
    const q = parseOr400(InvoiceStatusQuerySchema, req.query);
    store.tick();
    store.getInvoiceRec(id); // 404 early
    const ifNoneMatch = req.headers['if-none-match'];
    if (ifNoneMatch && q.waitSeconds && ifNoneMatch === store.statusEtag(id)) {
      await new Promise<void>((resolve) => {
        const deadline = setTimeout(done, q.waitSeconds! * 1000);
        function onChange(): void {
          store.tick();
          if (store.statusEtag(id) !== ifNoneMatch) done();
        }
        function done(): void {
          clearTimeout(deadline);
          store.events.off('change', onChange);
          resolve();
        }
        store.events.on('change', onChange);
        req.raw.on('close', done);
      });
    }
    const etag = store.statusEtag(id);
    reply.header('etag', etag).header('cache-control', 'no-cache');
    if (ifNoneMatch && ifNoneMatch === etag) return reply.code(304).send();
    return send(reply, 200, InvoiceStatusSchema, store.getStatus(id));
  });

  app.post('/invoices/:id/attempts', async (req, reply) => {
    const { id } = parseOr400(IdParams, req.params);
    requireBuyerOrMerchant(req, id, true);
    const body = parseOr400(StartAttemptRequestSchema, req.body);
    const { attempt, resumed } = store.startAttempt(id, body, scenarioHeader(req));
    if (resumed) reply.header('attempt-resumed', 'true');
    return send(reply, resumed ? 200 : 201, AttemptSchema, attempt);
  });

  const attemptInvoice = (id: string): string => store.getAttemptRec(id).invoiceId;

  app.get('/attempts/:id', async (req, reply) => {
    const { id } = parseOr400(IdParams, req.params);
    requireBuyerOrMerchant(req, attemptInvoice(id));
    return send(reply, 200, AttemptSchema, store.getAttempt(id));
  });

  app.patch('/attempts/:id', async (req, reply) => {
    const { id } = parseOr400(IdParams, req.params);
    requireBuyerOrMerchant(req, attemptInvoice(id), true);
    const body = parseOr400(PatchAttemptRequestSchema, req.body);
    return send(reply, 200, AttemptSchema, store.patchAttempt(id, body));
  });

  app.post('/attempts/:id/submit', async (req, reply) => {
    const { id } = parseOr400(IdParams, req.params);
    requireBuyerOrMerchant(req, attemptInvoice(id), true);
    return send(reply, 202, SubmitAttemptResponseSchema, await store.submit(id));
  });

  app.post('/sponsor', async (req, reply) => {
    const body = parseOr400(SponsorRequestSchema, req.body);
    requireBuyerOrMerchant(req, body.invoiceId, true);
    return send(reply, 200, SponsorResponseSchema, await store.sponsor(body, scenarioHeader(req)));
  });

  /** JSON-RPC proxy to the bundler for the wallet's gas estimation and receipt reads (chain mode only). */
  app.post('/bundler', async (req, reply) => {
    if (!opts.chain) throw new HttpError(404, 'NOT_FOUND', '/bundler is only available with MOCK_CHAIN=sim');
    const body = req.body as { id?: unknown; method?: unknown; params?: unknown };
    const id = body?.id ?? null;
    if (typeof body?.method !== 'string' || !BUNDLER_PROXY_METHODS.has(body.method)) {
      return reply.code(200).send({
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not allowed through /bundler: ${String(body?.method)} (submit goes through POST /attempts/:id/submit)` },
      });
    }
    const res = await fetch(opts.chain.bundlerUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id, method: body.method, params: Array.isArray(body.params) ? body.params : [] }),
      signal: AbortSignal.timeout(20_000),
    });
    return reply.code(200).type('application/json').send(await res.text());
  });

  app.post('/webhooks/provider', async (_req, reply) => reply.code(202).send({}));

  // ---- mock controls (not part of the contract) ---------------------------------------
  app.get('/__mock/state', async () => ({ mode: opts.chain ? 'chain' : 'timer', pollerError: poller?.lastError ?? null, ...store.snapshot() }));

  app.post('/__mock/reset', async (req) => {
    const body = parseOr400(
      z.object({ scenario: z.enum(MockScenario).optional(), seed: z.enum(SEED_NAMES).optional() }).default({}),
      req.body ?? {},
    );
    if (body.seed && opts.chain) throw new HttpError(400, 'VALIDATION_FAILED', 'The demo seed is timer-mode only (chain-mode invoices must be real on-chain)');
    store.reset(body.scenario);
    idem.clear();
    if (body.seed !== 'demo') return { ok: true, scenario: store.defaultScenario };
    const seededNow = await seedDemo(store, { buyer: opts.seedBuyer });
    return { ok: true, scenario: store.defaultScenario, seeded: seededNow.length };
  });

  app.post('/__mock/mine', async (req) => {
    const body = parseOr400(z.object({ blocks: z.number().int().min(1).max(500).default(1) }).default({ blocks: 1 }), req.body ?? {});
    if (opts.chain) {
      await rpc(opts.chain.rpcUrl, 'anvil_mine', [`0x${body.blocks.toString(16)}`]);
      await poller?.tick();
      return { head: store.head.number };
    }
    return { head: store.mine(body.blocks) };
  });

  app.post('/__mock/time', async (req) => {
    const body = parseOr400(z.object({ advanceSeconds: z.number().int().min(0).max(86_400) }), req.body);
    const clock = opts.clock as { advance?: (s: number) => void };
    if (typeof clock.advance !== 'function') throw new HttpError(400, 'VALIDATION_FAILED', 'Clock is not adjustable');
    clock.advance(body.advanceSeconds);
    store.tick();
    return { now: store.now() };
  });

  app.post('/__mock/transfer', async (req, reply) => {
    const body = parseOr400(
      z.object({
        invoiceId: InvoiceIdSchema,
        amount: BaseUnitsSchema.optional(),
        from: AddressSchema.optional(),
        token: AddressSchema.optional(),
        to: AddressSchema.optional(),
        late: z.boolean().optional(),
      }),
      req.body,
    );
    return send(reply, 201, VerifiedTransferSchema, store.injectTransfer(body));
  });

  return { app, store, poller, seeded };
}

export { parseMockScenario };
