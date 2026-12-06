# 02 · Checkout API, Data Model, State Machines and Reconciliation Worker

Scope: `services/api` (Fastify), `services/worker` (reconciliation), and the enums/zod schemas they share in `packages/shared`. Sponsorship rules for `POST /sponsor` are in section 01; here it is only referenced. Chain: Base Sepolia `84532` (simulator: `31337`).

> Aligned with DEVELOPMENT_PLAN_v0.3. `services/api` and `services/worker` are **user-owned**; this section is their spec. The request/response shapes below are the API contract, maintained as zod schemas in `packages/shared` and served in-memory by `packages/mock-api` (port 8787) for UI work. EntryPoint is v0.8 (`0x4337…f108`) unless the Alto fallback to v0.7 is triggered; values in examples follow v0.8.

Design rules this section relies on:
- **Evidence comes only from the chain.** Client claims, provider webhooks and bundler acks are *hints* that schedule a check. They never move an invoice to PAID.
- **Every state change is a compare-and-set** (`WHERE state = :prev`) inside one SQLite transaction, followed by an `audit_events` row.
- **Amounts** are decimal integer strings in base units (`"10000000"` = 10 DEMOUSD). Compare them with `BigInt`, never `Number`.
- **Addresses** are stored lowercased and compared lowercased. Timestamps are INTEGER unix seconds (UTC), which matches block timestamps.

## 1. SQLite schema

Connection setup: `PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;`. Every write transaction uses `BEGIN IMMEDIATE`, which takes the write lock up front so a read cannot be upgraded halfway through.

```sql
CREATE TABLE invoices (
  id                  TEXT PRIMARY KEY,               -- 'inv_' + ULID
  merchant_id         TEXT NOT NULL,
  external_ref        TEXT,                           -- merchant order id
  state               TEXT NOT NULL CHECK (state IN
                        ('AWAITING_PAYMENT','CONFIRMING','PAID','NEEDS_REVIEW','EXPIRED')),
  state_version       INTEGER NOT NULL DEFAULT 0,     -- bumped on every transition (CAS + ETag)
  chain_id            INTEGER NOT NULL,
  token_address       TEXT NOT NULL,
  token_decimals      INTEGER NOT NULL DEFAULT 6,
  amount              TEXT NOT NULL CHECK (amount GLOB '[1-9]*' AND amount NOT GLOB '*[^0-9]*'),
  buyer_address       TEXT NOT NULL,                  -- expected smart-account sender
  receiving_address   TEXT NOT NULL UNIQUE,           -- one fresh address per invoice
  receiving_index     INTEGER NOT NULL UNIQUE,        -- HD derivation index (merchant xpub)
  checkout_token_hash TEXT NOT NULL,                  -- sha256 of the buyer bearer token
  review_reason       TEXT,                           -- UNDERPAID | OVERPAID | LATE | ...
  paid_transfer_id    INTEGER REFERENCES verified_transfers(id),
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
  grace_seconds INTEGER NOT NULL DEFAULT 120, updated_at INTEGER NOT NULL,
  UNIQUE (merchant_id, external_ref)
);
CREATE INDEX invoices_open ON invoices(state, expires_at);

CREATE TABLE payment_attempts (
  id               TEXT PRIMARY KEY,                  -- 'att_' + ULID
  invoice_id       TEXT NOT NULL REFERENCES invoices(id),
  seq              INTEGER NOT NULL,                  -- 1, 2, 3 ... per invoice
  state            TEXT NOT NULL CHECK (state IN ('CREATED','SIGNED','SUBMITTED',
                     'INCLUDED_SUCCESS','INCLUDED_REVERTED','DROPPED','REJECTED_SPONSORSHIP','UNKNOWN')),
  state_version    INTEGER NOT NULL DEFAULT 0,
  sender           TEXT NOT NULL,
  entry_point      TEXT NOT NULL,
  op_nonce         TEXT,                              -- uint256 as decimal string
  user_op_json     TEXT,                              -- signed UserOperation (public data only)
  user_op_hash     TEXT UNIQUE,                       -- saved BEFORE submit
  sponsorship_id   INTEGER REFERENCES sponsorship_ledger(id),
  valid_until      INTEGER,                           -- paymaster validUntil (hard death time)
  submit_started_at INTEGER, submit_acked_at INTEGER, submit_error TEXT,
  bundle_tx_hash   TEXT, included_block_number INTEGER, included_block_hash TEXT,
  actual_gas_cost_wei TEXT,
  resolved_at      INTEGER,                           -- set once the outcome cannot change
  resolution_reason TEXT,
  next_check_at    INTEGER NOT NULL DEFAULT 0, check_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  UNIQUE (invoice_id, seq)
);
-- At most ONE unresolved attempt per invoice. "Unresolved" = resolved_at IS NULL, which
-- covers CREATED/SIGNED/SUBMITTED/UNKNOWN and INCLUDED_* that are below the confirmation threshold.
CREATE UNIQUE INDEX one_open_attempt_per_invoice ON payment_attempts(invoice_id)
  WHERE resolved_at IS NULL;
CREATE INDEX attempts_due ON payment_attempts(next_check_at) WHERE resolved_at IS NULL;

CREATE TABLE verified_transfers (
  id                INTEGER PRIMARY KEY,
  chain_id          INTEGER NOT NULL,
  tx_hash           TEXT NOT NULL,
  log_index         INTEGER NOT NULL,
  block_number      INTEGER NOT NULL, block_hash TEXT NOT NULL, block_timestamp INTEGER NOT NULL,
  token_address     TEXT NOT NULL, from_address TEXT NOT NULL, to_address TEXT NOT NULL,
  amount            TEXT NOT NULL,
  user_op_hash      TEXT,
  attempt_id        TEXT REFERENCES payment_attempts(id),
  invoice_id        TEXT REFERENCES invoices(id),     -- set when the transfer relates to the invoice
  candidate_invoice_id TEXT REFERENCES invoices(id),  -- set for UNMATCHED_* (which invoice it touched)
  classification    TEXT NOT NULL CHECK (classification IN ('EXACT','UNDERPAID','OVERPAID','LATE',
                      'DUPLICATE_AFTER_PAID','EXTRA_ON_REVIEW','UNMATCHED_WRONG_TOKEN',
                      'UNMATCHED_WRONG_SENDER','UNMATCHED_WRONG_DESTINATION')),
  source            TEXT NOT NULL CHECK (source IN ('ATTEMPT_RECEIPT','ADDRESS_SCAN')),
  confirmations     INTEGER NOT NULL,                 -- depth when recorded
  recorded_at       INTEGER NOT NULL,
  UNIQUE (chain_id, tx_hash, log_index)
);
CREATE INDEX vt_invoice ON verified_transfers(invoice_id);

CREATE TABLE fulfillments (
  id                   INTEGER PRIMARY KEY,
  invoice_id           TEXT NOT NULL UNIQUE REFERENCES invoices(id),
  verified_transfer_id INTEGER NOT NULL UNIQUE REFERENCES verified_transfers(id),
  kind                 TEXT NOT NULL DEFAULT 'DEMO_UNLOCK',
  payload_json         TEXT NOT NULL,                 -- e.g. {"unlockCode":"DT-7Q2F"}
  created_at           INTEGER NOT NULL
);

CREATE TABLE sponsorship_ledger (                     -- rules: see sponsorship section
  id            INTEGER PRIMARY KEY,
  attempt_id    TEXT NOT NULL REFERENCES payment_attempts(id),
  invoice_id    TEXT NOT NULL REFERENCES invoices(id),
  sender        TEXT NOT NULL, op_nonce TEXT NOT NULL,
  request_hash  TEXT NOT NULL,                        -- hash of the unsigned op sent for sponsorship
  decision      TEXT NOT NULL CHECK (decision IN ('APPROVED','DENIED')),
  deny_code     TEXT,
  max_cost_wei  TEXT NOT NULL DEFAULT '0',            -- reserved against the budget
  actual_cost_wei TEXT,                               -- filled in by the worker from the receipt
  valid_after INTEGER, valid_until INTEGER, created_at INTEGER NOT NULL,
  UNIQUE (attempt_id, request_hash)                   -- same request returns the same decision
);

CREATE TABLE worker_leases (
  name TEXT PRIMARY KEY,           -- 'reconciler' | 'scanner' | 'expirer'
  holder TEXT NOT NULL, epoch INTEGER NOT NULL, expires_at INTEGER NOT NULL, heartbeat_at INTEGER NOT NULL
);
CREATE TABLE chain_cursors (
  name TEXT PRIMARY KEY, chain_id INTEGER NOT NULL,
  last_block INTEGER NOT NULL, last_block_hash TEXT NOT NULL, updated_at INTEGER NOT NULL
);

CREATE TABLE idempotency_keys (
  scope        TEXT NOT NULL,       -- caller identity: 'merchant:<id>' or 'checkout:<invoice_id>'
  key          TEXT NOT NULL,       -- Idempotency-Key header (UUID, client generated)
  method TEXT NOT NULL, path TEXT NOT NULL,
  request_hash TEXT NOT NULL,       -- sha256 of canonical JSON body
  status       TEXT NOT NULL CHECK (status IN ('IN_PROGRESS','DONE')),
  response_code INTEGER, response_body TEXT,
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,   -- keep 24 h
  PRIMARY KEY (scope, key)
);

CREATE TABLE audit_events (        -- append-only
  id INTEGER PRIMARY KEY, at INTEGER NOT NULL,
  actor TEXT NOT NULL,             -- 'api' | 'worker:<holder>#<epoch>' | 'merchant:<id>' | 'webhook'
  entity_type TEXT NOT NULL, entity_id TEXT NOT NULL, event TEXT NOT NULL,
  from_state TEXT, to_state TEXT, correlation_id TEXT, data_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX audit_by_entity ON audit_events(entity_type, entity_id, id);
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_events BEGIN SELECT RAISE(ABORT,'append-only'); END;
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_events BEGIN SELECT RAISE(ABORT,'append-only'); END;
```

`packages/shared` exports matching types:

```ts
export const InvoiceState = ['AWAITING_PAYMENT','CONFIRMING','PAID','NEEDS_REVIEW','EXPIRED'] as const;
export const AttemptState = ['CREATED','SIGNED','SUBMITTED','INCLUDED_SUCCESS','INCLUDED_REVERTED',
  'DROPPED','REJECTED_SPONSORSHIP','UNKNOWN'] as const;
export type BaseUnits = string & { __brand: 'BaseUnits' };       // /^[0-9]+$/, parse with BigInt
export const BaseUnitsSchema = z.string().regex(/^(0|[1-9][0-9]*)$/) as unknown as z.ZodType<BaseUnits>;
```

## 2. State machines

### 2.1 Invoice

| # | From | Event | To | Guard / side effect |
|---|---|---|---|---|
| I1 | AWAITING_PAYMENT | attempt → SUBMITTED | CONFIRMING | `now < expires_at`; same txn as the attempt update |
| I2 | CONFIRMING | attempt's transfer confirmed and canonical, classified EXACT | PAID | amount == expected; `block_timestamp ≤ expires_at + grace`; insert fulfillment |
| I3 | CONFIRMING | attempt → INCLUDED_REVERTED / DROPPED / REJECTED_SPONSORSHIP (resolved) | AWAITING_PAYMENT | `now < expires_at`; otherwise go to EXPIRED (I5) |
| I4 | AWAITING_PAYMENT | scanner: confirmed direct transfer, EXACT, on time | PAID | from == buyer, to == receiving address, token == DEMOUSD; insert fulfillment |
| I5 | AWAITING_PAYMENT, CONFIRMING | expiry tick | EXPIRED | `now ≥ expires_at` AND no unresolved attempt |
| I6 | AWAITING_PAYMENT, CONFIRMING | confirmed matching transfer, amount < expected | NEEDS_REVIEW | `review_reason='UNDERPAID'`; no fulfillment, no top-up |
| I7 | AWAITING_PAYMENT, CONFIRMING | confirmed matching transfer, amount > expected | NEEDS_REVIEW | `review_reason='OVERPAID'`; no automatic refund |
| I8 | AWAITING_PAYMENT, CONFIRMING, EXPIRED | confirmed matching transfer, `block_timestamp > expires_at + grace` | NEEDS_REVIEW | `review_reason='LATE'` (any amount) |
| I9 | PAID | another confirmed matching transfer | PAID (unchanged) | record `DUPLICATE_AFTER_PAID`; fulfillment untouched; audit `exception.second_payment` |
| I10 | NEEDS_REVIEW | another confirmed matching transfer | NEEDS_REVIEW | record `EXTRA_ON_REVIEW` |
| I11 | any | transfer with wrong token / sender / destination | unchanged | record `UNMATCHED_*` with `invoice_id=NULL`, `candidate_invoice_id` set |
| I12 | CONFIRMING | attempt → UNKNOWN | CONFIRMING | stays put; new attempts stay blocked |

A "matching transfer" has the same chain, token, `from == buyer_address` and `to == receiving_address`. Wrong-chain transfers are never seen, because the worker watches only the configured chain. A client that reports a different `chainId` gets a 422. PAID, NEEDS_REVIEW and EXPIRED do not move to another state in P0. EXPIRED can only go to NEEDS_REVIEW (I8). Operator resolution is P1.

```mermaid
stateDiagram-v2
  [*] --> AWAITING_PAYMENT
  AWAITING_PAYMENT --> CONFIRMING: attempt SUBMITTED
  CONFIRMING --> PAID: exact, on time, confirmed
  AWAITING_PAYMENT --> PAID: direct exact transfer (scanner)
  CONFIRMING --> AWAITING_PAYMENT: attempt reverted/dropped/rejected
  AWAITING_PAYMENT --> EXPIRED: now >= expires_at
  CONFIRMING --> EXPIRED: attempt failed after expiry
  AWAITING_PAYMENT --> NEEDS_REVIEW: under/over/late
  CONFIRMING --> NEEDS_REVIEW: under/over/late
  EXPIRED --> NEEDS_REVIEW: late payment
  PAID --> PAID: second payment (exception row)
  NEEDS_REVIEW --> NEEDS_REVIEW: extra transfer
```

### 2.2 Payment attempt

| # | From | Event | To | Guard / side effect |
|---|---|---|---|---|
| A1 | — | `POST /invoices/:id/attempts` | CREATED | invoice AWAITING_PAYMENT, not expired, no unresolved attempt (enforced by the unique index) |
| A2 | CREATED | `/sponsor` denies | REJECTED_SPONSORSHIP | `resolved_at=now`; nothing was signed, so the buyer is never charged |
| A3 | CREATED | PATCH `{event:"signed"}` | SIGNED | server recomputes the userOpHash and it must equal the one sent; callData == `transfer(receiving, amount)`; sender == buyer; paymaster data == ledger APPROVED row |
| A4 | SIGNED | `POST /submit` (write-ahead) | SUBMITTED | `submit_started_at` set **before** the bundler call; invoice I1 |
| A5 | SUBMITTED | bundler returns a definite paymaster rejection (`-32501`, AA3x) | REJECTED_SPONSORSHIP | resolved; invoice I3 |
| A6 | SUBMITTED | bundler returns a definite validation rejection (`-32500`, `-32602`, AA2x) | DROPPED | resolved; invoice I3 |
| A7 | SUBMITTED, UNKNOWN | receipt `success=true` | INCLUDED_SUCCESS | store block number/hash; `resolved_at` stays NULL until confirmed |
| A8 | SUBMITTED, UNKNOWN | receipt `success=false` | INCLUDED_REVERTED | same as A7 |
| A9 | INCLUDED_* | block hash no longer canonical before threshold | SUBMITTED | clear the inclusion fields; audit `reorg.detected` |
| A10 | INCLUDED_* | depth ≥ N and block hash still canonical | (same) | `resolved_at=now`; final transaction (§4) |
| A11 | SUBMITTED, SIGNED, UNKNOWN | proven non-inclusion (§5) | DROPPED | resolved; invoice I3/I5 |
| A12 | SUBMITTED | RPC/bundler errors for > 3 min, or contradictory answers | UNKNOWN | keep polling with backoff |
| A13 | CREATED | invoice expired with nothing signed | DROPPED | `resolution_reason='ABANDONED'` |

```mermaid
stateDiagram-v2
  [*] --> CREATED
  CREATED --> SIGNED: userOpHash saved
  CREATED --> REJECTED_SPONSORSHIP: sponsor denied
  CREATED --> DROPPED: abandoned
  SIGNED --> SUBMITTED: submit (write-ahead)
  SIGNED --> DROPPED: validUntil passed
  SUBMITTED --> INCLUDED_SUCCESS: receipt success
  SUBMITTED --> INCLUDED_REVERTED: receipt !success
  SUBMITTED --> REJECTED_SPONSORSHIP: paymaster rejected
  SUBMITTED --> DROPPED: rejected / proven not included
  SUBMITTED --> UNKNOWN: cannot determine
  UNKNOWN --> INCLUDED_SUCCESS: receipt found
  UNKNOWN --> INCLUDED_REVERTED: receipt found
  UNKNOWN --> DROPPED: proven not included
  INCLUDED_SUCCESS --> SUBMITTED: reorg before threshold
  INCLUDED_REVERTED --> SUBMITTED: reorg before threshold
```

An INCLUDED_SUCCESS attempt does not by itself mean PAID. The worker decodes the receipt's Transfer logs. If no log matches (for example, the op paid someone else), it records `UNMATCHED_WRONG_DESTINATION` and the invoice follows I3.

## 3. REST API (`services/api`)

**Auth.** Merchant routes take `Authorization: Bearer <merchant_api_key>`. Buyer/wallet routes take `Authorization: Bearer <checkout_token>`. The checkout token is returned once on invoice creation and embedded in the checkout link. Only its sha256 is stored.

**Errors** all use the same shape: `{"error":{"code":"INVOICE_EXPIRED","message":"...","details":{}}}`.

**Idempotency.** Every POST and PATCH needs an `Idempotency-Key` header (400 `IDEMPOTENCY_KEY_REQUIRED` without one). The key is looked up by `(scope, key)`:
- Same key and same `request_hash`: the stored response is replayed.
- Same key while still IN_PROGRESS: 409 `IDEMPOTENCY_IN_PROGRESS`.
- Same key with a different body: 422 `IDEMPOTENCY_KEY_REUSED`.

The domain uniqueness rules (one open attempt, unique userOpHash) are a second layer behind this. They still hold even when the client loses or changes its keys.

| Method & path | Caller | Purpose |
|---|---|---|
| POST `/invoices` | merchant | create invoice |
| GET `/invoices/:id` | buyer or merchant | full invoice and current attempt |
| GET `/invoices/:id/status` | buyer | small poll payload, `ETag` = `state_version`, optional `?waitSeconds=20` long-poll |
| POST `/invoices/:id/attempts` | buyer | start **or resume** an attempt |
| GET `/attempts/:id` | buyer | attempt detail (used for reload recovery) |
| PATCH `/attempts/:id` | buyer | record the signed op and userOpHash (before submit); client-submit results (fallback mode) |
| POST `/attempts/:id/submit` | buyer | server relays the op to the bundler |
| POST `/sponsor` | wallet | paymaster policy (ERC-7677; JSON-RPC alias `/paymaster/rpc`); see section 01 §4. Writes `sponsorship_ledger` rows, which PATCH `{event:"signed"}` checks (A3). Signed `validUntil = min(now + 10 min, expires_at + grace)` |
| GET `/merchant/invoices` | merchant | list with verified amount, difference and exceptions |
| GET `/merchant/invoices/:id` | merchant | attempts, transfers, fulfillment, audit trail |
| POST `/webhooks/provider` | bundler/RPC provider | trigger only |
| GET `/health` | ops | liveness and readiness |

**POST /invoices**
```json
// req  (Idempotency-Key: 5d0c...)
{ "externalRef": "order-1042", "amount": "10000000", "buyerAddress": "0xAbc...", "ttlSeconds": 900 }
// 201
{ "id": "inv_01JE...", "state": "AWAITING_PAYMENT", "chainId": 84532,
  "token": { "address": "0xDem...", "symbol": "DEMOUSD", "decimals": 6 },
  "amount": "10000000", "receivingAddress": "0x7f3...", "buyerAddress": "0xabc...",
  "expiresAt": 1765000900, "serverNow": 1765000000,
  "checkoutToken": "ct_9Hq...", "checkoutUrl": "http://localhost:5173/pay/inv_01JE...#ct_9Hq..." }
```
Errors: 400 `VALIDATION_FAILED` (amount not base units, `ttlSeconds` outside 60–3600), 409 `EXTERNAL_REF_EXISTS`.

**GET /invoices/:id/status** → `200 {"id":"inv_..","state":"CONFIRMING","stateVersion":3,"attempt":{"id":"att_..","state":"SUBMITTED","userOpHash":"0x.."},"confirmations":{"current":2,"required":5},"expiresAt":1765000900,"serverNow":1765000312}`. Returns 304 when `If-None-Match` matches.

**POST /invoices/:id/attempts** (start or resume)
```json
// req
{ "sender": "0xabc...", "chainId": 84532 }
// 201 (new) or 200 (resumed, with header "Attempt-Resumed: true")
{ "id": "att_01JE...", "seq": 1, "state": "SIGNED", "userOpHash": "0x9e1...",
  "call": { "to": "0xDem...", "data": "0xa9059cbb...", "value": "0" },
  "entryPoint": "0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108", "validUntil": 1765001020 }
```
The handler runs one `BEGIN IMMEDIATE` transaction. It selects the attempt where `resolved_at IS NULL`. If there is one, it returns it whatever its state, and the wallet continues from that state: CREATED means sign, SIGNED means submit, anything later means wait. If there is none, it inserts a new attempt with `seq = max+1`. The unique index blocks a second open attempt even if the code has a bug. Errors: 409 `INVOICE_NOT_PAYABLE` (PAID / NEEDS_REVIEW / EXPIRED), 410 `INVOICE_EXPIRED`, 422 `SENDER_MISMATCH`, 422 `WRONG_CHAIN`.

**PATCH /attempts/:id**
```json
// before submit (required):
{ "event": "signed", "userOp": { "sender": "0xabc...", "nonce": "0x0", "callData": "0x...",
  "paymaster": "0x...", "paymasterData": "0x...", "signature": "0x..." }, "userOpHash": "0x9e1..." }
// after a client-side submit (fallback mode only):
{ "event": "client_submitted", "bundlerReturnedHash": "0x9e1..." }
{ "event": "client_submit_failed", "rpcError": { "code": -32501, "message": "AA33 reverted" } }
// 200 → attempt object
```
Errors: 409 `ATTEMPT_STATE_CONFLICT` (for example, `signed` on a SUBMITTED attempt with a *different* hash; the same hash is a no-op 200), 422 `USEROP_HASH_MISMATCH`, 422 `CALLDATA_NOT_INVOICE`, 422 `SPONSORSHIP_NOT_APPROVED`.

**POST /attempts/:id/submit** → `202 {"id":"att_..","state":"SUBMITTED","userOpHash":"0x9e1.."}`. On a timeout it still returns `202` with `"bundlerAck": false`. Errors: 409 `ATTEMPT_NOT_SIGNED`, 410 `INVOICE_EXPIRED` (submission refused at or after `expires_at`), 502 `SPONSORSHIP_REJECTED` (attempt is now REJECTED_SPONSORSHIP; the UI says *"Sponsorship unavailable — you were not charged"*). Repeat calls on a SUBMITTED attempt re-send the same op. The bundler deduplicates by hash, so this is safe.

**Recommendation: the server relays the op to the bundler.** Reasons:
1. The bundler/paymaster API key stays server-side.
2. The write-ahead order (save hash → mark SUBMITTED → send) runs in one place we control. The server cannot "forget" a submission the way a closed browser tab can.
3. One code path maps bundler error codes to A5/A6.
4. The worker can call `eth_sendUserOperation` again with the same op while it is unresolved.

Client-submit through `PATCH client_submitted` stays available as a simulator/debug fallback. It is not the default.

**Save the operation reference before submitting.** The userOpHash is deterministic: `keccak(pack(userOp), entryPoint, chainId)`. It is known as soon as the op is signed, so the order is:
1. The wallet signs and PATCHes the full signed op and its hash (SIGNED).
2. Only then does it call `/submit`.
3. The server commits SUBMITTED, then calls the bundler.

Every failure in between leaves a durable hash that the worker can look up with `eth_getUserOperationReceipt`. A request timeout, a crash or a closed tab therefore never forces a fresh signature that could pay twice. After a reload, the wallet calls `POST /invoices/:id/attempts` again, gets the same attempt back, and shows its state.

**GET /merchant/invoices?state=NEEDS_REVIEW&limit=50&cursor=…**
```json
{ "items": [{ "id": "inv_..", "externalRef": "order-1042", "state": "NEEDS_REVIEW",
  "expectedAmount": "10000000", "verifiedAmount": "9900000", "difference": "-100000",
  "reviewReason": "UNDERPAID", "attempts": 1, "exceptions": ["UNDERPAID"],
  "explorerUrl": "https://sepolia.basescan.org/tx/0x..", "fulfilled": false }], "nextCursor": null }
```
`verifiedAmount` is the sum of the related `verified_transfers` (excluding UNMATCHED_*). `difference` = verified − expected.

**POST /webhooks/provider.** The route checks the HMAC signature header first (401 if it is invalid). It then pulls out any `userOpHash`, `txHash` or `address`, sets `next_check_at = now` on matching unresolved attempts, writes an audit row `webhook.nudge`, and returns `202 {}`. It **never** changes invoice or attempt state.

## 4. Reconciliation worker (`services/worker`)

The worker runs as one process with three loops: reconciler, scanner and expirer. Each loop holds its own lease. Config:
- `POLL_MS=2000` (Base block time is about 2 s)
- `CONFIRMATIONS=5` on Base Sepolia, `2` on the simulator
- `LEASE_TTL=30s`
- `GRACE=120s`
- `DROP_MARGIN=60s`
- `FINALITY_MODE=depth` (P0); production uses `finalized`

**Lease (prevents double processing).**
```sql
INSERT INTO worker_leases(name,holder,epoch,expires_at,heartbeat_at) VALUES(:n,:me,1,:now+30,:now)
ON CONFLICT(name) DO UPDATE SET holder=:me, epoch=epoch+1, expires_at=:now+30, heartbeat_at=:now
  WHERE worker_leases.expires_at < :now;                   -- take over only an expired lease
-- renew: UPDATE worker_leases SET expires_at=:now+30, heartbeat_at=:now WHERE name=:n AND holder=:me AND epoch=:e
```
If the acquire call changes no row, another worker holds the lease. A worker that loses its lease stops the tick. The final transaction re-checks `holder/epoch`, which acts as a fencing token, so a paused worker that wakes up after losing its lease cannot commit. Every write also uses state CAS and the UNIQUE keys. Even if two workers did run at once, the result would still be one transfer row and one fulfillment.

**Reconciler tick**
1. Acquire or renew the `reconciler` lease. If that fails, sleep `POLL_MS` and retry.
2. `head = eth_getBlockByNumber('latest')`. Select attempts with `resolved_at IS NULL AND next_check_at <= now AND state IN ('SIGNED','SUBMITTED','UNKNOWN','INCLUDED_SUCCESS','INCLUDED_REVERTED')`, ordered by `next_check_at`, limit 50.
3. For each attempt `a`:
   1. If `a.state = SIGNED` and `submit_started_at IS NULL`: if `now > a.valid_until + DROP_MARGIN`, go to A11 (DROPPED). Otherwise skip, because the buyer has not submitted yet.
   2. `r = eth_getUserOperationReceipt(a.user_op_hash)`. On an RPC error, increment `check_count` and set backoff. After 3 minutes of errors, apply A12 (UNKNOWN). Continue to the next attempt.
   3. If `r == null`, check `eth_getUserOperationByHash` (is it still in the mempool?) and `EntryPoint.getNonce(sender, key)`:
      - If `now > a.valid_until + DROP_MARGIN` and the receipt is still null, apply A11 (DROPPED, `reason='EXPIRED_VALIDITY'`). The paymaster signature has expired, so this op can never be included.
      - If the on-chain nonce is greater than `a.op_nonce` and there is still no receipt, apply A12 (UNKNOWN, `reason='NONCE_CONSUMED_NO_RECEIPT'`). Alert, and rescan the logs (step 3.4).
      - In every other case, if the op is not in the mempool and `submit_started_at` is set, re-send it once with `eth_sendUserOperation` (idempotent by hash). Set `next_check_at = now + backoff` and continue.
   4. Verify the receipt independently. Fetch `tx = eth_getTransactionReceipt(r.receipt.transactionHash)`. Find the EntryPoint `UserOperationEvent` whose `topics[1] == a.user_op_hash`, and require `sender == a.sender`. Take `success` from that event. The outer `tx.status == 1` is **not** enough.
   5. Slice this op's logs: the logs in `tx.logs` after the previous `UserOperationEvent` (or `BeforeExecution`) and before this op's `UserOperationEvent`. This must agree with `r.logs`.
   6. If `success == false`, apply A8 (INCLUDED_REVERTED) with the block number and hash. Otherwise apply A7, and decode every `Transfer(address,address,uint256)` log in the slice into candidates `{token: log.address, from, to, amount, logIndex}`.
   7. Confirmation and reorg check:
      - `depth = head.number - blockNumber + 1`. If `depth < CONFIRMATIONS`, set `next_check_at = now + 2s` and continue. The UI shows `confirmations.current`.
      - Re-read `eth_getBlockByNumber(blockNumber).hash`. If it differs from the stored `included_block_hash`, apply A9 (back to SUBMITTED) and continue.
      - Re-read `eth_getTransactionReceipt(txHash)`. It must not be null and its `blockHash` must equal the stored one.
   8. Classify each candidate against the invoice:
      - `token != invoice.token`: UNMATCHED_WRONG_TOKEN
      - `from != buyer`: UNMATCHED_WRONG_SENDER
      - `to != receiving_address`: UNMATCHED_WRONG_DESTINATION
      - otherwise, given the current invoice state, use `classifyMatch()`:
        - PAID: DUPLICATE_AFTER_PAID
        - NEEDS_REVIEW: EXTRA_ON_REVIEW
        - `blockTs > expires_at + grace`: LATE
        - amount < expected: UNDERPAID
        - amount > expected: OVERPAID
        - else: EXACT

      A reverted op has no candidates. It resolves the attempt and the invoice follows I3.
   9. **One transaction** (`BEGIN IMMEDIATE`):
      ```sql
      -- a) fencing
      SELECT 1 FROM worker_leases WHERE name='reconciler' AND holder=:me AND epoch=:epoch;  -- else ROLLBACK
      -- b) per candidate
      INSERT INTO verified_transfers(chain_id,tx_hash,log_index,...,classification,source)
        VALUES (...,'ATTEMPT_RECEIPT') ON CONFLICT(chain_id,tx_hash,log_index) DO NOTHING;
      UPDATE verified_transfers SET attempt_id=COALESCE(attempt_id,:att), user_op_hash=COALESCE(user_op_hash,:h)
        WHERE chain_id=:c AND tx_hash=:tx AND log_index=:li;     -- scanner may have inserted it first
      -- c) invoice CAS (only for the newly inserted EXACT / UNDERPAID / OVERPAID / LATE row)
      UPDATE invoices SET state=:to, paid_transfer_id=:vt_if_paid, review_reason=:reason,
             state_version=state_version+1, updated_at=:now
        WHERE id=:inv AND state=:prev_state;                     -- 0 rows → ROLLBACK, re-read, retry tick
      -- d) fulfillment, only when :to='PAID'
      INSERT INTO fulfillments(invoice_id,verified_transfer_id,payload_json,created_at)
        VALUES (:inv,:vt,:payload,:now) ON CONFLICT(invoice_id) DO NOTHING;
      -- e) attempt resolution CAS
      UPDATE payment_attempts SET resolved_at=:now, state_version=state_version+1
        WHERE id=:att AND state=:a_state AND resolved_at IS NULL;
      -- f) sponsorship_ledger.actual_cost_wei = r.actualGasCost; g) audit_events rows for every change
      COMMIT;
      ```
      If the INSERT was a no-op because the row already exists, the invoice is not changed again; that makes reprocessing idempotent. For a reverted, dropped or unmatched attempt, step c becomes `CONFIRMING → AWAITING_PAYMENT`, or `→ EXPIRED` when `now ≥ expires_at`.
4. Renew the lease and sleep `POLL_MS`.

Backoff for `next_check_at`:
- 2 s while SUBMITTED for under 1 min
- then 5 s, 15 s, and a 60 s cap
- reset to `now` by webhook nudges

**Receiving-address scanner** (its own `scanner` lease). It catches direct transfers, second payments and late payments that did not go through an attempt.
1. Load the cursor `chain_cursors['transfers']`. Check that `last_block_hash` is still canonical. If it is not, rewind 64 blocks. (This can only happen with a reorg deeper than CONFIRMATIONS, so log it at `error`.)
2. `to = head - CONFIRMATIONS + 1`; `from = last_block + 1`; cap the range at 500 blocks.
3. `watch` = the receiving addresses of invoices created in the last 7 days, in **any** state, because PAID and EXPIRED invoices must still catch second and late payments.
4. `eth_getLogs({fromBlock, toBlock, topics:[TransferSig, null, watch.map(pad32)]})`, with **no** `address` filter, so wrong-token transfers to our addresses are seen too.
5. For each log, fetch its block (for the hash and timestamp). Run the same `classify()` as step 3.8, using the invoice found by `to`.
6. Run the same final transaction as step 3.9 with `source='ADDRESS_SCAN'` and `attempt_id` taken from any attempt where `bundle_tx_hash = log.txHash`. Deduplication on `(chain_id, tx_hash, log_index)` means it does not matter whether the scanner or the reconciler records the transfer first.
7. Advance the cursor to `(to, hash(to))` in the same transaction as the last batch.

Logs from a reverted inner call are never emitted, so a Transfer log in a canonical block is valid evidence, even without an attempt.

**Expirer** (every 5 s): `UPDATE invoices SET state='EXPIRED', ... WHERE state='AWAITING_PAYMENT' AND expires_at <= :now AND NOT EXISTS (SELECT 1 FROM payment_attempts WHERE invoice_id=invoices.id AND resolved_at IS NULL)`. It also applies A13 to CREATED attempts on expired invoices first, plus an audit row per invoice. CONFIRMING invoices are never expired directly. They reach EXPIRED through I3/I5 once their attempt resolves.

**Confirmation rule.** The testnet rule (5 blocks deep, block hash re-checked) is a demo setting. Production on an OP-stack L2 should wait for the `finalized` block tag (L1-finalized batch, roughly 15–20 min) or a documented risk-based depth. The `FINALITY_MODE=depth|finalized` config switch keeps both options in the code.

## 5. Timeout and recovery rules

| Situation | What the system does | When a fresh signature is allowed |
|---|---|---|
| `/submit` request times out (client or bundler side) | The attempt is already SUBMITTED with a saved hash. The client keeps polling `/status`. The worker looks up the receipt and re-sends the same op if it is missing from the mempool. | Not while the attempt is unresolved |
| Browser reload or crash after signing | `POST /attempts` returns the same SIGNED/SUBMITTED attempt. The wallet resumes and never re-prompts. | No |
| Bundler definitely rejects (A5/A6) | Attempt resolved; invoice back to AWAITING_PAYMENT | Yes, right away (the op never entered a mempool) |
| Op not included (dropped from the mempool) | Stays SUBMITTED until `now > valid_until + DROP_MARGIN` with no receipt → DROPPED | Yes, after DROPPED is committed |
| UNKNOWN (RPC down, or nonce consumed with no receipt) | Invoice stays CONFIRMING. Polling continues; the address scanner is the independent backstop. | Only after a transition to DROPPED (validity window passed **and** the scanner cursor has moved past `valid_until` with no matching transfer) or to INCLUDED_* |
| Op included but reverted | INCLUDED_REVERTED, resolved at the confirmation depth | Yes, after it is resolved |

Two protections make double payment impossible even if a rule is wrong:
1. **Bounded lifetime.** The sponsorship section sets the paymaster `validUntil` to `min(now + 10 min, expires_at + grace)`. After that time the EntryPoint rejects the op, so "not included by validUntil" means it will never be included.
2. **Nonce replacement.** A new attempt reuses the EntryPoint nonce of the previous attempt if that nonce is still unused (`getNonce` equals the old `op_nonce`). The old op and the new op are mutually exclusive on-chain.

## 6. Expiry, clock and late payments

- **TTL**: 15 min by default (`ttlSeconds=900`, allowed range 60–3600). `POST /attempts` is refused when less than 60 s remain, so a buyer does not start signing an invoice that is about to expire.
- **Grace window**: 120 s. A transfer counts as on time when `block_timestamp ≤ expires_at + grace`. Because `validUntil ≤ expires_at + grace`, a sponsored op submitted before expiry can never land late. The grace window therefore only matters for direct transfers and for submissions made at the last moment.
- **Late**: a matching transfer with `block_timestamp > expires_at + grace` is classified LATE, so the invoice goes to NEEDS_REVIEW, whether it was AWAITING_PAYMENT, CONFIRMING or EXPIRED. There is no fulfillment and no automatic refund in P0.
- **Clocks**:
  - API and worker use server UTC (NTP-synced) for TTL and lease decisions.
  - Payment timeliness uses the **block timestamp**, which both buyer and merchant can verify.
  - Responses include `serverNow` so the wallet's countdown does not depend on the device clock.
  - The worker logs a warning if `|server − latest block ts| > 30 s`.

## 7. Observability

- **Structured logs** use pino JSON with the fields `ts, level, svc ('api'|'worker'), loop, msg, correlationId, invoiceId, attemptId, userOpHash, txHash, state_from, state_to, durationMs`. The API creates `correlationId` from `X-Request-Id` and stores it on audit rows. Secrets are redacted: API keys, `checkout_token` and `Authorization`. Signatures are public, but they are truncated in logs.
- **audit_events** gets one row for every state transition, sponsorship decision, webhook nudge, bundler call outcome, reorg detection, exception (`exception.second_payment`, `exception.unmatched_transfer`) and lease takeover. `GET /merchant/invoices/:id` renders these rows as a timeline. That timeline is the evidence for the 90-second walkthrough: who signed, who paid gas, and why the order was released.
- **GET /health**
  ```json
  { "status": "ok", "db": { "ok": true, "walMode": true },
    "chain": { "chainId": 84532, "head": 18233410, "headAgeSec": 3 },
    "bundler": { "ok": true, "entryPoint": "0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108" },
    "worker": { "reconciler": { "holder": "w-1", "heartbeatAgeSec": 2 },
                "scanner": { "cursor": 18233405, "lagBlocks": 5 } },
    "queues": { "unresolvedAttempts": 1, "unknownAttempts": 0, "needsReview": 2 } }
  ```
  The endpoint returns `503` with `status:"degraded"` when any of these hold:
  - the DB check fails
  - `headAgeSec > 60`
  - the worker heartbeat is older than 2 × LEASE_TTL
  - `scanner.lagBlocks > CONFIRMATIONS + 50`

  `/health/live` stays a plain 200 for the process supervisor.
- **Counters** (logged every 60 s, no metrics stack in P0): attempts by terminal state, sponsorship approved/denied, transfers by classification, reorgs detected, RPC errors.
