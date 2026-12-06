# services/api — USER-OWNED

This folder belongs to the user, who writes the real checkout API (Fastify + SQLite) here.
Agents must not add code to it.

Until it exists, `packages/mock-api` serves the same contract on port 8787 so the UIs can be built.
Run the real API on **port 8787** too, so the apps work unchanged.

## Contract

Import every request/response type, enum and error code from **`@ubay/shared`** (add
`"@ubay/shared": "workspace:*"` to this package's dependencies). Do not redefine them here. Validate
request bodies with the exported zod schemas, and send responses that parse with the response schemas:
the contract tests run the same schemas against the mock and against this service.

Specs: [docs/sections/02-backend-and-reconciliation.md](../../docs/sections/02-backend-and-reconciliation.md) §1–§3, §5–§7
(data model, state machines, REST API, timeouts, expiry, observability) and
[docs/sections/01-chain-and-sponsorship.md](../../docs/sections/01-chain-and-sponsorship.md) §4 (sponsorship policy and deny codes).

## Endpoints to implement

| Method & path | Caller | Request schema | Response schema |
|---|---|---|---|
| POST `/invoices` | merchant | `CreateInvoiceRequestSchema` | 201 `CreateInvoiceResponseSchema` |
| GET `/invoices/:id` | buyer or merchant | — | `InvoiceSchema` |
| GET `/invoices/:id/status` | buyer | `InvoiceStatusQuerySchema` (`?waitSeconds`), `If-None-Match` | `InvoiceStatusSchema` + `ETag`, or 304 |
| POST `/invoices/:id/attempts` | buyer | `StartAttemptRequestSchema` | 201 new / 200 resumed (`Attempt-Resumed: true`) `AttemptSchema` |
| GET `/attempts/:id` | buyer | — | `AttemptSchema` |
| PATCH `/attempts/:id` | buyer | `PatchAttemptRequestSchema` (`signed` / `client_submitted` / `client_submit_failed`) | `AttemptSchema` |
| POST `/attempts/:id/submit` | buyer | `{}` | 202 `SubmitAttemptResponseSchema` |
| POST `/sponsor` (+ ERC-7677 JSON-RPC alias `/paymaster/rpc`) | wallet | `SponsorRequestSchema` | `SponsorResponseSchema`; denials = error envelope with a `SponsorDenyCode` and `SPONSOR_DENY_INFO[code].httpStatus` |
| GET `/merchant/invoices` | merchant | `MerchantInvoiceListQuerySchema` | `MerchantInvoiceListResponseSchema` |
| GET `/merchant/invoices/:id` | merchant | — | `MerchantInvoiceDetailSchema` |
| POST `/webhooks/provider` | provider | HMAC header | 202 `{}` (never changes state) |
| GET `/health`, `/health/live` | ops | — | `HealthResponseSchema` (200 ok / 503 degraded) |

Cross-cutting rules (section 02 §3):
- Auth: `Authorization: Bearer <merchant_api_key>` (merchant) or `Bearer <checkout_token>` (buyer; store only its sha256).
- Every POST/PATCH requires `Idempotency-Key` (`IDEMPOTENCY_KEY_REQUIRED`, `IDEMPOTENCY_IN_PROGRESS`, `IDEMPOTENCY_KEY_REUSED`).
- Errors: `ErrorEnvelopeSchema` = `{"error":{"code","message","details"}}` with codes from `ApiErrorCode`.
- Amounts are `BaseUnits` strings; compare with BigInt. Timestamps are unix seconds; include `serverNow`.
- CORS for http://localhost:5173 and http://localhost:5174.
- Testnet only: call `assertTestnet(chainId)` at startup.
