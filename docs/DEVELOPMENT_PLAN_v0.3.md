# Ubay Wallet | Demo Development Plan v0.3

**Date:** 2026-12-05
**Status:** Planning complete; build in progress. Nothing tested or deployed yet.

Supersedes PLAN v0.2. Detailed references (kept in sync with this plan): `docs/sections/01-chain-and-sponsorship.md`, `02-backend-and-reconciliation.md`, `03-frontend.md`, `04-testing-milestones-risks.md`. If a section file and this plan disagree, this plan wins.

---

## 1. P0 goal and scope

P0 goal: A buyer with zero test ETH pays a 10 DEMOUSD invoice using a smart wallet. Ubay sponsors the gas. The merchant independently verifies the transfer and records fulfillment exactly once.

This is a testnet product prototype, not a production wallet. DEMOUSD is a fictional ERC-20 token with no monetary value. Ubay Wallet owns the signing experience; the merchant checkout owns the invoice, payment verification, and fulfillment decision.

| Area | Scope (v0.2 wording) |
|---|---|
| Wallet UI | Show network, smart account address, token balance, payment review, and a receipt. Disable repeat submission while an attempt is unresolved. After reload, recover the existing attempt from the backend rather than asking the buyer to sign again. |
| Checkout API | Create and read invoices, start or resume an attempt, and expose payment status. Store the invoice ID, buyer, receiving address, chain ID, token contract, amount in integer base units, and expiry. Keep payment attempts and verified transfers as separate records. |
| Sponsorship | Reuse an existing ERC-4337 smart account and a compatible bundler/paymaster. Sponsor only the intended account's single approved transfer to an active invoice address, for the quoted token and amount. Reject arbitrary calls and batches in P0. Enforce a per-operation cap and an overall budget; if sponsorship is unavailable, show a clear error and do not silently charge the buyer. |
| Reconciliation worker | Poll the operation and chain receipts; provider notifications can trigger a check but are not proof of payment. Check UserOperation success, not just success of the bundler's outer transaction. Match the actual transfer by chain, token contract, sender, recipient, and amount. Deduplicate transfers by chain ID + transaction hash + log index. Update the invoice and insert a uniquely keyed fulfillment record in one database transaction. |
| Merchant view | Show expected amount, verified amount, difference, payment attempts, and exception reason. Use demo fulfillment only, such as unlocking a fictional purchase; no real goods are shipped. |

Payment and retry rules (v0.2): Awaiting payment → Confirming → Paid is the happy path. A failed attempt does not pay the invoice; a new attempt is allowed only after the previous outcome is resolved. Underpaid, overpaid or late payments go to Needs review with no automatic top-up, refund or fulfillment. Wrong chain, token, sender or destination does not credit the invoice. A token symbol or screenshot is not evidence of payment.

Out of scope for P0: mainnet, real customer funds, VCC issuance, cross-chain transfers. P1 (later): EIP-7702, limited session keys for Dream Town, operator-approved top-ups and refunds.

---

## 2. Ownership

| Package | Owner | Contents |
|---|---|---|
| `services/api` | **User** | Checkout API (Fastify + SQLite), incl. `POST /sponsor` policy endpoint (ERC-7677, `/paymaster/rpc` alias) and the server-side relay to the bundler |
| `services/worker` | **User** | Reconciliation: reconciler, address scanner, expirer |
| `packages/shared` | Claude / subagents | **API contract as zod schemas — the source of truth both sides import**; state enums + transition tables, sponsor error codes, formatting, UI status map, theme, deployment address registry |
| `packages/mock-api` | Claude / subagents | In-memory mock of the API contract on :8787 for UI development, with scriptable states |
| `apps/wallet` | Claude / subagents | Buyer signing app (React + Vite + TS, viem, permissionless.js) |
| `apps/merchant` | Claude / subagents | Checkout page + merchant dashboard |
| `contracts/` | Claude / subagents | DEMOUSD, VerifyingPaymaster deploy, setup scripts (Foundry) |
| `sim/` | Claude / subagents | anvil + Alto + deploy, fault injection, FakeClock, scenarios |
| `e2e/` | Claude / subagents | Playwright specs, invariant helpers |

Interface rule: any change to request/response shapes is made in `packages/shared` first and agreed with the user. Contract tests run the same fixtures against `packages/mock-api` and the user's `services/api`.

---

## 3. Architecture overview

### 3.1 Repo layout and ports

```
ubay-wallet/
  apps/wallet          :5173   buyer wallet (/, /pay/:invoiceId#<checkoutToken>, /settings)
  apps/merchant        :5174   checkout (/checkout/:id) + dashboard (/dashboard, /dashboard/invoices/:id)
  services/api         :8787   checkout API + POST /sponsor            [user]
  services/worker              reconciler / scanner / expirer          [user]
  packages/shared              zod API contract, enums, format, theme
  packages/mock-api    :8787   in-memory API mock (instead of services/api during UI dev)
  contracts/                   Foundry: DemoUSD, VerifyingPaymaster, Deploy + SetupBuyer scripts
  sim/                         docker-compose: anvil :8545, alto :4337, contracts one-shot
  e2e/                         Playwright
  docs/
```

| Service | Port | Chain IDs |
|---|---|---|
| Wallet | 5173 | — |
| Merchant | 5174 | — |
| API (user's or mock) | 8787 | — |
| anvil | 8545 | 31337 (local) |
| Alto bundler (local) | 4337 | 31337 |
| Pimlico bundler (testnet) | hosted | 84532 (Base Sepolia) |

### 3.2 Payment sequence

```mermaid
sequenceDiagram
  autonumber
  participant M as Merchant app (:5174)
  participant W as Ubay Wallet (:5173)
  participant A as services/api (:8787)
  participant B as Bundler (Alto / Pimlico)
  participant E as EntryPoint v0.8
  participant K as services/worker
  M->>A: POST /invoices (amount, buyerAddress, ttl 900 s)
  A-->>M: invoice + checkoutUrl /pay/<id>#<token>
  W->>A: GET /invoices/:id (Bearer checkoutToken)
  A-->>W: amount, receivingAddress, token, chainId, expiresAt
  W->>A: POST /invoices/:id/attempts
  A-->>W: attempt (CREATED)
  W->>A: POST /sponsor (pm_getPaymasterStubData, then pm_getPaymasterData)
  A-->>W: signed paymasterData (sponsorship_ledger row APPROVED)
  Note over W: Buyer reviews and signs locally (test key never leaves browser)
  W->>A: PATCH /attempts/:id {event:"signed", userOp, userOpHash}
  A-->>W: attempt SIGNED (checked against ledger row)
  W->>A: POST /attempts/:id/submit
  A->>A: commit SUBMITTED, invoice CONFIRMING
  A->>B: eth_sendUserOperation(op, EntryPoint)
  B->>E: handleOps([op])
  E-->>E: validate paymaster sig, deploy account (first op), execute transfer
  K->>B: eth_getUserOperationReceipt(userOpHash)
  K->>E: verify UserOperationEvent.success + Transfer log via node RPC
  K->>K: wait CONFIRMATIONS, re-check block hash
  K->>A: one DB txn: verified_transfer + invoice PAID + one fulfillment
  M->>A: GET /invoices/:id/status → PAID
  W->>A: GET /invoices/:id/status → PAID (receipt)
```

### 3.3 Who signs, who pays gas, who verifies

| Question | Answer | Evidence |
|---|---|---|
| Who signs the payment? | The buyer, in the browser, with a local test key (owner of the SimpleAccount). The backend never sees the key. | Signature on the UserOp; network tab / API logs show no key |
| Who authorises sponsorship? | `services/api` `POST /sponsor` signs `paymasterData` with `SPONSOR_SIGNER_PK` after the policy checks. | `sponsorship_ledger` row, `audit_events` |
| Who pays gas? | Ubay's VerifyingPaymaster deposit in the EntryPoint. Buyer ETH stays 0. | `UserOperationEvent.paymaster`, `actualGasCost`, explorer |
| Who submits? | `services/api` relays the stored signed op to the bundler. | `submit_started_at`, bundler response |
| Who verifies payment? | `services/worker`, from chain data only (UserOperationEvent success + Transfer log + confirmations). | `verified_transfers`, `fulfillments`, audit timeline |
| Who decides fulfillment? | The worker's single DB transaction; never the wallet, a URL, a webhook or a bundler ack. | Exactly one `fulfillments` row |

---

## 4. Decisions (FINAL)

These apply everywhere, including the section files.

| # | Topic | Decision |
|---|---|---|
| D1 | EntryPoint | **v0.8** `0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108`, configurable (`ENTRYPOINT_ADDRESS`, `ENTRYPOINT_VERSION`). Fallback **v0.7** `0x0000000071727De22E5E9d8BAf0edAc6f37da032` only if the local bundler (Alto) can't run v0.8. Never forked in code. |
| D2 | Smart account | SimpleAccount (eth-infinitism, v0.8) via permissionless.js `toSimpleSmartAccount({ entryPoint: { address, version: "0.8" } })` |
| D3 | Bundler | Pimlico on Base Sepolia; Alto (Docker) locally |
| D4 | Paymaster | Self-hosted VerifyingPaymaster contract; policy in `services/api` `POST /sponsor` (ERC-7677 `pm_getPaymasterStubData` / `pm_getPaymasterData`) |
| D5 | Confirmations | Config `CONFIRMATIONS`: simulator **2**, Base Sepolia **5**. Production (documented, not built): `FINALITY_MODE=finalized`. |
| D6 | Invoice expiry | TTL **15 min (900 s)**, grace **120 s**; timeliness judged by **block timestamp** (`block_timestamp ≤ expires_at + grace`) |
| D7 | Paymaster validity | `validUntil = min(now + 10 min, expires_at + grace)`, `validAfter = now − 30 s` |
| D8 | Submission | Server relays the UserOp to the bundler (`POST /attempts/:id/submit`). Signed op + `userOpHash` saved via `PATCH /attempts/:id` **before** submit. |
| D9 | Sponsorship ledger | `POST /sponsor` writes `sponsorship_ledger` rows; `PATCH /attempts/:id {event:"signed"}` checks the signed op against the APPROVED row (422 `SPONSORSHIP_NOT_APPROVED` otherwise). Sponsorship approval leaves the attempt `CREATED`. |
| D10 | Wrong sender / token / destination | Recorded in `verified_transfers` as `UNMATCHED_WRONG_SENDER / _TOKEN / _DESTINATION` (`invoice_id` NULL, `candidate_invoice_id` set); invoice unchanged. No `unmatched_transfers` table, no `ORPHANED` state. |
| D11 | Buyer's 100 DEMOUSD | Setup script mints to the buyer's **counterfactual** smart-account address before deployment. The first payment UserOp carries the factory data and is sponsored. No faucet op is sponsored. |
| D12 | Checkout link | `http://localhost:5173/pay/<invoiceId>#<checkoutToken>` (token in URL fragment). Wallet loads amount/recipient from the API only. |
| D13 | Ports / chains | wallet 5173, merchant 5174, API (user's or mock) 8787, anvil 8545, Alto 4337. Chain IDs 31337 local, 84532 Base Sepolia. |
| D14 | Amounts | DEMOUSD has 6 decimals; amounts are base-unit decimal strings (`"10000000"` = 10 DEMOUSD), compared with `BigInt`. |

Also fixed (from the section files): invoice receiving addresses derived per invoice from a merchant xpub; SQLite with WAL and `BEGIN IMMEDIATE`; every state change is a compare-and-set plus an `audit_events` row; testnet-only guard (exit unless chain is 31337 or 84532).

---

## 5. Chain, contracts and sponsorship (detail: section 01)

### 5.1 Contracts and setup

| Item | Detail |
|---|---|
| DEMOUSD | `ERC20` + `Ownable`, name "Demo USD", symbol `DEMOUSD`, 6 decimals. `mint(to, amt) onlyOwner`; owner = deployer key (never leaves `contracts/.env` / CI secrets). No public faucet. Sim-only `SimDemoUSD` adds `setPaused` for revert tests. |
| Deploy | `forge script script/Deploy.s.sol --rpc-url $BASE_SEPOLIA_RPC_URL --broadcast --verify`: DemoUSD + VerifyingPaymaster(EP, `SPONSOR_SIGNER_ADDRESS`), `deposit{value: PAYMASTER_DEPOSIT_WEI}` (e.g. 0.05 ETH). Writes `contracts/deployments/84532.json`, imported by `packages/shared`. |
| Buyer funding (D11) | Buyer address = `toSimpleSmartAccount(...).address` before deployment (stored on the buyer record, used as `buyerAddress`). `pnpm setup:buyer` → `SetupBuyer.s.sol` runs `mint(counterfactualAddr, 100e6)`. First payment op carries `factory` + `factoryData = createAccount(owner, 0)`. |
| Test signer key | `VITE_TEST_SIGNER_PK` (sim, e2e, recorded demo) so setup can precompute the address; otherwise generated in the browser and the address passed to `setup:buyer --account`. Throwaway testnet key only. |
| Receiving addresses | BIP-32 from `MERCHANT_XPUB`, path `m/44'/60'/0'/0/i`, `i` = monotonic invoice index; API holds only the xpub. Receiving an ERC-20 costs the merchant nothing; sweeping is out of scope. |

### 5.2 Sponsorship policy — `POST /sponsor` (user-owned)

Input `{ invoiceId, attemptId, userOperation }`. All checks must pass, in order:

| # | Check | Deny code |
|---|---|---|
| 1 | `userOp.sender == invoice.buyer_address` | `SPONSOR_DENIED_SENDER` |
| 2 | callData decodes (SimpleAccount ABI) to `execute` (selector `0xb61d27f6`); `executeBatch` / unknown selector rejected | `SPONSOR_DENIED_CALLDATA` |
| 3 | `value == 0` | `SPONSOR_DENIED_VALUE` |
| 4 | `dest == invoice.token`; inner `func` is exactly `transfer(to, amount)` with no trailing bytes (re-encode and byte-compare) | `SPONSOR_DENIED_TOKEN` / `SPONSOR_DENIED_CALLDATA` |
| 5 | `to == invoice.receiving_address` | `SPONSOR_DENIED_RECIPIENT` |
| 6 | `amount == BigInt(invoice.amount)` | `SPONSOR_DENIED_AMOUNT` |
| 7 | invoice `AWAITING_PAYMENT` and `now < expires_at − SPONSOR_EXPIRY_SKEW_S` | `SPONSOR_INVOICE_INACTIVE` |
| 8 | this attempt is the invoice's only unresolved attempt and is `CREATED` (index `UNIQUE(invoice_id) WHERE resolved_at IS NULL`) | `SPONSOR_ATTEMPT_IN_FLIGHT` |
| 9 | if `factory` set: `== SIMPLE_ACCOUNT_FACTORY` and `factoryData == createAccount(buyer.owner, 0)` | `SPONSOR_DENIED_INITCODE` |
| 10 | `maxCost = maxFeePerGas × (preVerificationGas + verificationGasLimit + callGasLimit + paymasterVerificationGasLimit + paymasterPostOpGasLimit) ≤ SPONSOR_MAX_WEI_PER_OP`, and `maxFeePerGas ≤ SPONSOR_MAX_FEE_PER_GAS_WEI` | `SPONSOR_CAP_EXCEEDED` |
| 11 | Budget, in one `BEGIN IMMEDIATE`: `SUM(COALESCE(actual_cost_wei, max_cost_wei))` over APPROVED ledger rows `+ maxCost ≤ SPONSOR_BUDGET_WEI`; insert APPROVED row keyed `(attempt_id, request_hash)` | `SPONSOR_BUDGET_EXHAUSTED` |
| 12 | Window: `validAfter = now − 30 s`, `validUntil = min(now + 600 s, expires_at + grace)` | — |

- `pm_getPaymasterStubData` runs checks 1–9 and returns dummy data (no budget reserved). `pm_getPaymasterData` runs all checks, writes the ledger row, signs `getHash(userOp, validUntil, validAfter)`. Attempt stays `CREATED`.
- The worker later sets `actual_cost_wei` from `UserOperationEvent.actualGasCost`, or `'0'` when the attempt resolves without inclusion (releases the reservation).
- The on-chain VerifyingPaymaster only checks the signature and window, so all policy is unit-testable TypeScript. Claude supplies allowed/denied op fixtures in `packages/shared`.

| Code | HTTP / JSON-RPC | Attempt state after | UI message |
|---|---|---|---|
| `SPONSOR_DENIED_SENDER` | 403 / −32001 | REJECTED_SPONSORSHIP | "This wallet isn't the expected payer." |
| `SPONSOR_DENIED_CALLDATA` | 403 / −32002 | REJECTED_SPONSORSHIP | "Only the quoted payment can be sponsored." |
| `SPONSOR_DENIED_VALUE` | 403 / −32003 | REJECTED_SPONSORSHIP | same |
| `SPONSOR_DENIED_TOKEN` | 403 / −32004 | REJECTED_SPONSORSHIP | same |
| `SPONSOR_DENIED_RECIPIENT` | 403 / −32005 | REJECTED_SPONSORSHIP | same |
| `SPONSOR_DENIED_AMOUNT` | 403 / −32006 | REJECTED_SPONSORSHIP | same |
| `SPONSOR_DENIED_INITCODE` | 403 / −32007 | REJECTED_SPONSORSHIP | same |
| `SPONSOR_INVOICE_INACTIVE` | 409 / −32010 | REJECTED_SPONSORSHIP | "This invoice can no longer be paid." |
| `SPONSOR_ATTEMPT_IN_FLIGHT` | 409 / −32011 | unchanged (UI resumes existing attempt) | "A payment is already in progress." |
| `SPONSOR_CAP_EXCEEDED` | 422 / −32020 | REJECTED_SPONSORSHIP | "Network fees are too high to sponsor right now." |
| `SPONSOR_BUDGET_EXHAUSTED` | 503 / −32021 | REJECTED_SPONSORSHIP | "Sponsorship budget is used up for this demo." |
| `SPONSOR_UNAVAILABLE` | 503 / −32030 | CREATED (retryable) | "Sponsorship is temporarily unavailable." |

**Hard rule: no buyer-paid fallback.** The wallet always attaches the paymaster; `buildPaymentOp()` throws if `paymaster` is undefined. There is no "pay gas yourself" path. Unit + e2e tests assert this.

Paymaster ops: worker alerts when `EntryPoint.balanceOf(paymaster) < SPONSOR_MIN_DEPOSIT_WEI`; below it `/sponsor` returns `SPONSOR_UNAVAILABLE`. Signer rotation via `setVerifyingSigner` (VERIFY) or redeploy.

### 5.3 UserOperation lifecycle (wallet side)

| Step | Action |
|---|---|
| 1 Build | `POST /invoices/:id/attempts` → attempt + terms. Encode `execute(token, 0, transfer(receivingAddress, amount))`; add factory data if undeployed. |
| 2 Nonce | `EntryPoint.getNonce(sender, 0)` (key 0, ops strictly sequential) |
| 3 Stub | `pm_getPaymasterStubData` |
| 4 Estimate | `eth_estimateUserOperationGas`; fees from `pimlico_getUserOperationGasPrice` (or `eth_maxPriorityFeePerGas` locally) |
| 5 Sponsor | `pm_getPaymasterData` → signed `paymasterData`; ledger row APPROVED; attempt stays CREATED |
| 6 Sign | Test signer signs `getUserOperationHash(op, EP, chainId)` locally |
| 7 Persist | `PATCH /attempts/:id {event:"signed", userOp, userOpHash}` → SIGNED |
| 8 Submit | `POST /attempts/:id/submit` → API commits SUBMITTED (invoice CONFIRMING), then `eth_sendUserOperation` |

Re-sending the same stored signed op is idempotent (hash covers all fields + EP + chainId; nonce consumed only on inclusion). The UI never re-signs while an attempt is SUBMITTED/UNKNOWN.

### 5.4 Confirmation and finality

| Env | Rule | Default |
|---|---|---|
| Simulator | `head − inclusionBlock + 1 ≥ CONFIRMATIONS` | 2 |
| Base Sepolia (P0) | same, on L2 `latest` | 5 (~10 s) |
| Production (documented only) | inclusion block ≤ `finalized` tag (`FINALITY_MODE=finalized`) | ~15–20 min on OP Stack (VERIFY Base figure) |

Reorg: on every check the worker re-fetches the tx receipt and compares the block hash. If it changed before the threshold, the attempt goes `INCLUDED_* → SUBMITTED` (A9), invoice stays CONFIRMING, polling resumes. Transfers are recorded only after the threshold on the canonical hash.

---

## 6. Backend: data model, state machines, API, worker (detail: section 02; user-owned)

### 6.1 SQLite schema (summary)

`PRAGMA journal_mode=WAL; foreign_keys=ON; busy_timeout=5000`; all writes `BEGIN IMMEDIATE`. Addresses lowercased; timestamps INTEGER unix seconds.

| Table | Key columns | Key constraints |
|---|---|---|
| `invoices` | `id` ('inv_'+ULID), `merchant_id`, `external_ref`, `state`, `state_version`, `chain_id`, `token_address`, `token_decimals`=6, `amount` (base-unit string), `buyer_address`, `receiving_address`, `receiving_index`, `checkout_token_hash`, `review_reason`, `paid_transfer_id`, `created_at`, `expires_at`, `grace_seconds`=120 | `UNIQUE(receiving_address)`, `UNIQUE(receiving_index)`, `UNIQUE(merchant_id, external_ref)`; state CHECK |
| `payment_attempts` | `id` ('att_'+ULID), `invoice_id`, `seq`, `state`, `sender`, `entry_point`, `op_nonce`, `user_op_json`, `user_op_hash`, `sponsorship_id`, `valid_until`, `submit_started_at/acked_at/error`, `bundle_tx_hash`, `included_block_number/hash`, `actual_gas_cost_wei`, `resolved_at`, `resolution_reason`, `next_check_at`, `check_count` | `UNIQUE(user_op_hash)`, `UNIQUE(invoice_id, seq)`, **`UNIQUE(invoice_id) WHERE resolved_at IS NULL`** |
| `verified_transfers` | `chain_id`, `tx_hash`, `log_index`, block number/hash/timestamp, token/from/to, `amount`, `user_op_hash`, `attempt_id`, `invoice_id`, `candidate_invoice_id`, `classification`, `source` (ATTEMPT_RECEIPT / ADDRESS_SCAN), `confirmations` | **`UNIQUE(chain_id, tx_hash, log_index)`**; classification ∈ EXACT, UNDERPAID, OVERPAID, LATE, DUPLICATE_AFTER_PAID, EXTRA_ON_REVIEW, UNMATCHED_WRONG_TOKEN, UNMATCHED_WRONG_SENDER, UNMATCHED_WRONG_DESTINATION |
| `fulfillments` | `invoice_id`, `verified_transfer_id`, `kind`='DEMO_UNLOCK', `payload_json` | **`UNIQUE(invoice_id)`**, `UNIQUE(verified_transfer_id)` |
| `sponsorship_ledger` | `attempt_id`, `invoice_id`, `sender`, `op_nonce`, `request_hash`, `decision` (APPROVED/DENIED), `deny_code`, `max_cost_wei`, `actual_cost_wei`, `valid_after`, `valid_until` | `UNIQUE(attempt_id, request_hash)` |
| `worker_leases` | `name` (reconciler/scanner/expirer), `holder`, `epoch`, `expires_at`, `heartbeat_at` | PK name; epoch = fencing token |
| `chain_cursors` | `name`, `chain_id`, `last_block`, `last_block_hash` | PK name |
| `idempotency_keys` | `scope`, `key`, method, path, `request_hash`, status, response, expires (24 h) | PK (scope, key) |
| `audit_events` | `actor`, `entity_type/id`, `event`, from/to state, `correlation_id`, `data_json` | append-only (triggers block UPDATE/DELETE) |

Full DDL: section 02 §1.

### 6.2 Invoice state machine

| # | From | Event | To | Guard / side effect |
|---|---|---|---|---|
| I1 | AWAITING_PAYMENT | attempt → SUBMITTED | CONFIRMING | `now < expires_at`; same txn |
| I2 | CONFIRMING | attempt's transfer confirmed, EXACT | PAID | `block_timestamp ≤ expires_at + grace`; insert fulfillment |
| I3 | CONFIRMING | attempt resolved REVERTED / DROPPED / REJECTED_SPONSORSHIP | AWAITING_PAYMENT | if `now ≥ expires_at` → EXPIRED |
| I4 | AWAITING_PAYMENT | scanner: confirmed direct EXACT transfer on time | PAID | from buyer, to receiving address, DEMOUSD; insert fulfillment |
| I5 | AWAITING_PAYMENT, CONFIRMING | expiry tick | EXPIRED | `now ≥ expires_at` and no unresolved attempt |
| I6 | AWAITING_PAYMENT, CONFIRMING | matching transfer, amount < expected | NEEDS_REVIEW | UNDERPAID; no fulfillment |
| I7 | AWAITING_PAYMENT, CONFIRMING | matching transfer, amount > expected | NEEDS_REVIEW | OVERPAID; no refund |
| I8 | AWAITING_PAYMENT, CONFIRMING, EXPIRED | matching transfer, `block_timestamp > expires_at + grace` | NEEDS_REVIEW | LATE |
| I9 | PAID | another matching transfer | PAID | `DUPLICATE_AFTER_PAID`; fulfillment untouched |
| I10 | NEEDS_REVIEW | another matching transfer | NEEDS_REVIEW | `EXTRA_ON_REVIEW` |
| I11 | any | wrong token / sender / destination | unchanged | `UNMATCHED_*`, `invoice_id` NULL, `candidate_invoice_id` set |
| I12 | CONFIRMING | attempt → UNKNOWN | CONFIRMING | new attempts blocked |

PAID, NEEDS_REVIEW and EXPIRED are terminal in P0 (except EXPIRED → NEEDS_REVIEW via I8). Wrong-chain transfers are never seen (worker watches only the configured chain; a client reporting another chainId gets 422).

### 6.3 Payment attempt state machine

| # | From | Event | To | Guard / side effect |
|---|---|---|---|---|
| A1 | — | `POST /invoices/:id/attempts` | CREATED | invoice payable, no unresolved attempt |
| A2 | CREATED | `/sponsor` denies | REJECTED_SPONSORSHIP | resolved; nothing signed |
| A3 | CREATED | PATCH `signed` | SIGNED | recomputed hash matches; callData == invoice transfer; sender == buyer; paymaster data == APPROVED ledger row |
| A4 | SIGNED | `POST /submit` (write-ahead) | SUBMITTED | `submit_started_at` set before bundler call; I1 |
| A5 | SUBMITTED | bundler paymaster rejection (−32501, AA3x) | REJECTED_SPONSORSHIP | resolved; I3 |
| A6 | SUBMITTED | bundler validation rejection (−32500, −32602, AA2x) | DROPPED | resolved; I3 |
| A7 | SUBMITTED, UNKNOWN | receipt `success=true` | INCLUDED_SUCCESS | unresolved until confirmed |
| A8 | SUBMITTED, UNKNOWN | receipt `success=false` | INCLUDED_REVERTED | same |
| A9 | INCLUDED_* | block hash no longer canonical before threshold | SUBMITTED | clear inclusion fields; `reorg.detected` |
| A10 | INCLUDED_* | depth ≥ CONFIRMATIONS, hash canonical | (same) | `resolved_at=now`; final txn |
| A11 | SIGNED, SUBMITTED, UNKNOWN | proven non-inclusion (`now > valid_until + DROP_MARGIN`, no receipt) | DROPPED | resolved; I3/I5 |
| A12 | SUBMITTED | RPC/bundler errors > 3 min or contradictory | UNKNOWN | keep polling |
| A13 | CREATED | invoice expired, nothing signed | DROPPED | `ABANDONED` |

INCLUDED_SUCCESS alone is not PAID: if no Transfer log matches, the worker records `UNMATCHED_WRONG_DESTINATION` and the invoice follows I3.

### 6.4 REST API (contract in `packages/shared`)

Auth: merchant routes `Bearer <merchant_api_key>`; buyer routes `Bearer <checkout_token>` (returned once, only sha256 stored). Errors `{"error":{"code","message","details"}}`. Every POST/PATCH requires `Idempotency-Key` (replay on same body; 409 `IDEMPOTENCY_IN_PROGRESS`; 422 `IDEMPOTENCY_KEY_REUSED`).

| Method & path | Caller | Purpose | Notable errors |
|---|---|---|---|
| POST `/invoices` | merchant | create; returns `checkoutToken`, `checkoutUrl` (`http://localhost:5173/pay/<id>#<token>`), `serverNow` | 400 `VALIDATION_FAILED` (ttl 60–3600), 409 `EXTERNAL_REF_EXISTS` |
| GET `/invoices/:id` | buyer / merchant | full invoice + current attempt | |
| GET `/invoices/:id/status` | buyer | small poll payload, `ETag`=`state_version`, `?waitSeconds=20`, `confirmations {current, required}` | 304 |
| POST `/invoices/:id/attempts` | buyer | start **or resume** (200 + `Attempt-Resumed: true`) | 409 `INVOICE_NOT_PAYABLE`, 410 `INVOICE_EXPIRED`, 422 `SENDER_MISMATCH`, 422 `WRONG_CHAIN`; refused when < 60 s remain |
| GET `/attempts/:id` | buyer | attempt detail (reload recovery) | |
| PATCH `/attempts/:id` | buyer | `signed` (required before submit); `client_submitted` / `client_submit_failed` (sim/debug fallback only) | 409 `ATTEMPT_STATE_CONFLICT`, 422 `USEROP_HASH_MISMATCH`, `CALLDATA_NOT_INVOICE`, `SPONSORSHIP_NOT_APPROVED` |
| POST `/attempts/:id/submit` | buyer | server relays op to bundler; 202 (`bundlerAck:false` on timeout); repeat = re-send same op | 409 `ATTEMPT_NOT_SIGNED`, 410 `INVOICE_EXPIRED`, 502 `SPONSORSHIP_REJECTED` |
| POST `/sponsor` (+ `/paymaster/rpc`) | wallet | ERC-7677 policy (§5.2); writes `sponsorship_ledger` | sponsor codes |
| GET `/merchant/invoices` | merchant | list: expected, verified, difference, reviewReason, exceptions, explorerUrl, fulfilled | |
| GET `/merchant/invoices/:id` | merchant | attempts, transfers, fulfillment, audit timeline | |
| POST `/webhooks/provider` | provider | HMAC-checked nudge only (`next_check_at = now`); never changes state | 401 |
| GET `/health`, `/health/live` | ops | db, chain head age, bundler EP, worker heartbeat, scanner lag, queues; 503 when degraded | |

Example `POST /invoices/:id/attempts` response: `{ "id":"att_01JE...", "seq":1, "state":"SIGNED", "userOpHash":"0x9e1...", "call":{"to":"0xDem...","data":"0xa9059cbb...","value":"0"}, "entryPoint":"0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108", "validUntil":1765001020 }`.

### 6.5 Reconciliation worker

Config: `POLL_MS=2000`, `CONFIRMATIONS` (2 sim / 5 testnet), `LEASE_TTL=30s`, `GRACE=120s`, `DROP_MARGIN=60s`, `FINALITY_MODE=depth`.

| Loop | Lease | What it does |
|---|---|---|
| Reconciler | `reconciler` | For unresolved attempts due for a check: SIGNED-not-submitted → DROPPED after `valid_until + DROP_MARGIN`; `eth_getUserOperationReceipt`; if null: check mempool + nonce, DROPPED after validity, UNKNOWN if nonce consumed without receipt, else re-send same op once; verify `UserOperationEvent` (topic = hash, sender matches) via node RPC — outer `tx.status` is not enough; slice this op's logs; A7/A8; wait for depth and re-check block hash (A9 on mismatch); classify each Transfer; final transaction. |
| Scanner | `scanner` | `eth_getLogs` for Transfer to receiving addresses of invoices from the last 7 days (any state), **no token filter**, up to `head − CONFIRMATIONS + 1`, max 500 blocks; cursor rewinds 64 blocks on reorg; same classify + final txn with `source='ADDRESS_SCAN'`. |
| Expirer | `expirer` (5 s) | A13 for CREATED attempts on expired invoices; AWAITING_PAYMENT → EXPIRED when no unresolved attempt. CONFIRMING never expires directly. |

Classification order: wrong token → `UNMATCHED_WRONG_TOKEN`; from ≠ buyer → `UNMATCHED_WRONG_SENDER`; to ≠ receiving → `UNMATCHED_WRONG_DESTINATION`; else by invoice state: PAID → DUPLICATE_AFTER_PAID; NEEDS_REVIEW → EXTRA_ON_REVIEW; `blockTs > expires_at + grace` → LATE; under → UNDERPAID; over → OVERPAID; else EXACT.

Final transaction (one `BEGIN IMMEDIATE`): (a) fencing check on lease holder/epoch; (b) `INSERT verified_transfers ... ON CONFLICT(chain_id,tx_hash,log_index) DO NOTHING` (+ backfill attempt link); (c) invoice CAS `WHERE state=:prev`; (d) `INSERT fulfillments ... ON CONFLICT(invoice_id) DO NOTHING` when PAID; (e) attempt resolution CAS; (f) ledger `actual_cost_wei`; (g) audit rows. Re-processing is a no-op.

Backoff: 2 s for the first minute while SUBMITTED, then 5 s, 15 s, capped at 60 s; webhook nudges reset to now.

### 6.6 Timeout and recovery

| Situation | System behaviour | Fresh signature allowed? |
|---|---|---|
| `/submit` times out | Attempt already SUBMITTED with saved hash; worker polls / re-sends same op | No, while unresolved |
| Reload / crash after signing | `POST /attempts` returns same attempt; wallet resumes | No |
| Bundler definite rejection (A5/A6) | Resolved; invoice → AWAITING_PAYMENT | Yes, immediately |
| Dropped from mempool | DROPPED after `valid_until + DROP_MARGIN` with no receipt | Yes, after DROPPED |
| UNKNOWN | Invoice stays CONFIRMING; scanner is the backstop | Only after DROPPED (validity passed **and** scanner past `valid_until`) or INCLUDED_* |
| Included but reverted | INCLUDED_REVERTED, resolved at depth | Yes, after resolution |

Double-payment backstops: bounded lifetime (`validUntil = min(now + 10 min, expires_at + grace)`), and nonce replacement (a new attempt reuses the old unused nonce, so old and new ops are mutually exclusive).

Clocks: server UTC for TTL and leases; **block timestamp** for payment timeliness; responses include `serverNow`; warn if server vs block time differ > 30 s.

Observability: pino JSON logs with correlation IDs (secrets redacted); `audit_events` row for every transition, sponsorship decision, nudge, bundler outcome, reorg, exception and lease takeover — rendered as the merchant timeline; counters logged every 60 s.

---

## 7. Frontend (detail: section 03; Claude-owned)

Ground rules: the API is the only source of truth for state; amounts formatted from base units with `formatUnits(amount, 6)`; "TESTNET – no real value" banner on every screen; React + Vite + TS, viem, permissionless.js, TanStack Query; types from `packages/shared`.

### 7.1 Screens

| Screen | Route | Key content / rules |
|---|---|---|
| Wallet home | `:5173/` | network badge (red "Wrong network" if ≠ `VITE_CHAIN_ID`), counterfactual smart-account address + copy, DEMOUSD and ETH balance (polled 10 s), test-signer info + reset |
| Payment review | `:5173/pay/:invoiceId#<token>` | amount, recipient (expandable full address), network, token, from, "Gas sponsored by Ubay – you pay 0", countdown from `expiresAt` + `serverNow`; decoded intent, not hex; Sign & Pay disabled on low balance |
| Pending / Confirming | same | "Submitted – waiting to be included", then "Confirming x/N" (N from API); op hash, explorer link; no pay-again button |
| Receipt | same | only when API says PAID: amount, gas paid by Ubay, signer, tx link, new balance |
| Error | same | icon, heading, cause, "not charged" line when true, one action |
| Checkout | `:5174/checkout/:invoiceId` | order, fictional item "Golden Badge", total, countdown, QR + "Open in Ubay Wallet" (the `checkoutUrl`), live status |
| Dashboard | `:5174/dashboard`, `/dashboard/invoices/:id` | table: invoice, expected, verified, diff, status, fulfillment; detail: exception, attempts, verified transfers (incl. flagged extras and unmatched), fulfillment, audit timeline |

Review wireframe:
```
┌──────────────────────────────────────────┐
│ ⚠ TESTNET – no real value                │
│ Pay Demo Shop                            │
│        10.00 DEMOUSD                     │
│ To        0x51bE…04aA        [▾ expand]  │
│ Network   Base Sepolia (84532)           │
│ Token     DEMOUSD  0x1c7D…a3E0           │
│ From      Your smart account 0x7a3F…9c21 │
│ Gas       Sponsored by Ubay – you pay 0  │
│ Expires   in 14:32                       │
│ You are sending 10.00 DEMOUSD to         │
│ Demo Shop. Nothing else is approved.     │
│ [        Sign & Pay        ]   Cancel    │
└──────────────────────────────────────────┘
```

### 7.2 Receiving an invoice

1. Checkout shows `http://localhost:5173/pay/<invoiceId>#<checkoutToken>` as QR and button.
2. Wallet validates the ID (zod), reads the token from `location.hash`, keeps it in memory/sessionStorage, sends it as Bearer, strips the fragment with `history.replaceState`.
3. `GET /invoices/:id` parsed with `InvoiceSchema`; amount, recipient, token, chainId, merchant name, expiry come **only** from the API. Other URL params are ignored.
4. Blocks signing if chainId ≠ `VITE_CHAIN_ID`, token ≠ configured DEMOUSD, or `buyerAddress` ≠ this smart account.

### 7.3 UI state mapping

| Invoice (+ latest attempt) | Wallet | Wallet button | Checkout | Dashboard |
|---|---|---|---|---|
| AWAITING_PAYMENT, none | Review | Sign & Pay | Awaiting payment + QR | Awaiting payment |
| AWAITING_PAYMENT + CREATED/SIGNED | Preparing payment… | disabled | Awaiting payment | Attempt listed |
| CONFIRMING + SUBMITTED | Submitted – waiting to be included | disabled | Confirming… | Attempt SUBMITTED |
| CONFIRMING + INCLUDED_SUCCESS | Confirming x/N | none | Confirming (x/N) – never "Paid" | CONFIRMING |
| PAID | Receipt | Back to wallet | Paid ✓ – Golden Badge unlocked | PAID, fulfillment |
| NEEDS_REVIEW | Payment received – merchant is reviewing | Back to merchant | Under review | Reason + diff |
| EXPIRED | Expired | Back to merchant | Expired – create a new order | EXPIRED |
| AWAITING_PAYMENT + INCLUDED_REVERTED | Payment failed on-chain | Try again | Awaiting payment | Attempt REVERTED |
| AWAITING_PAYMENT + DROPPED | Payment not included | Try again | Awaiting payment | Attempt DROPPED |
| AWAITING_PAYMENT + REJECTED_SPONSORSHIP | Error per code | Back to merchant | Awaiting payment | Attempt + code |
| AWAITING_PAYMENT + CREATED after SPONSOR_UNAVAILABLE | Sponsor not reachable | Try again (same attempt) | Awaiting payment | Attempt CREATED |
| any + UNKNOWN | Checking payment status… | disabled, no re-sign | unchanged | UNKNOWN |

"Paid / Complete / Success" wording only for PAID (shared `ui-status.ts`, unit-tested).

### 7.4 Double-submit and resume

- Call order after the tap: attempts → sponsor (stub, estimate, final) → sign → PATCH signed → POST submit → poll `/status`. The wallet never calls `eth_sendUserOperation` itself.
- Button disabled from first tap until terminal state (+ `useRef` lock).
- On reload: SIGNED-not-SUBMITTED → `POST /submit` (same op); SUBMITTED/UNKNOWN → poll only; CREATED → review again (deliberate tap).
- No automatic re-sign; Try again only per §7.3.

### 7.5 Error text

| Code / case | Heading | Body | Action |
|---|---|---|---|
| SPONSOR_DENIED_CALLDATA | Payment not sponsored | Ubay only sponsors the exact invoice transfer. Nothing was sent and you were not charged. | Back to merchant |
| SPONSOR_CAP_EXCEEDED | Payment not sponsored | This payment needs more gas than Ubay sponsors for a single payment. Nothing was sent and you were not charged. | Back to merchant |
| SPONSOR_BUDGET_EXHAUSTED | Sponsorship paused | Ubay's demo gas budget has run out. Nothing was sent and you were not charged. | Back to merchant |
| SPONSOR_UNAVAILABLE | Sponsor not reachable | We couldn't reach Ubay's gas sponsor. Nothing was sent and you were not charged. | Try again |
| Expired | This invoice has expired | The payment window closed. Nothing was sent. Ask the merchant for a new invoice. | Back to merchant |
| INCLUDED_REVERTED | Payment failed | The network rejected the transfer. Your DEMOUSD was not moved. | Try again |
| DROPPED | Payment not included | The payment wasn't picked up by the network. Your DEMOUSD was not moved. | Try again |

Branding, accessibility (mobile-first 480 px, 44 px targets, `aria-live`, 4.5:1 contrast, reduced motion), folder structure and the 90-second walkthrough script: section 03 §5–§8.

---

## 8. Testing and acceptance (detail: section 04)

| Layer | Tool | Runs against | Owner |
|---|---|---|---|
| Contract unit | `forge test` | DEMOUSD, VerifyingPaymaster | Claude |
| Unit | Vitest | shared, mock-api, apps (Claude); services incl. sponsor policy (user) | both |
| Contract | Vitest | zod fixtures vs mock-api and vs user's API | Claude |
| Integration | Vitest + `sim/` | anvil + Alto + API + worker + SQLite | scenarios Claude, backend user |
| E2E | Playwright | full stack on sim | Claude |
| Testnet | scripted + manual | Base Sepolia | Claude + user |

Every acceptance test asserts DB row counts + invoice state; amounts in base units; injected `Clock`. Default fixture `base`: buyer counterfactual account minted 100 DEMOUSD, 0 ETH; invoice 10 DEMOUSD, expiry now + 15 min.

### 8.1 Acceptance matrix

Inv = invoice state; Att = attempts; VT = `verified_transfers`; F = `fulfillments`. Layer: U unit, I integration, E e2e, T testnet.

| ID | Case | Expected DB | Expected UI | Layer |
|---|---|---|---|---|
| AT-01 | Zero ETH, exact payment | Inv PAID; Att 1 INCLUDED_SUCCESS; VT 1 EXACT; F 1; balances 100→90 / 0→10; buyer ETH 0 | Confirming → receipt; merchant diff 0 | I, E, T |
| AT-02 | Submitted, not confirmed | Inv CONFIRMING; F 0 | Confirming, never Paid | I, E |
| AT-03 | Outer tx ok, inner op reverts | Inv AWAITING_PAYMENT; Att INCLUDED_REVERTED; VT 0; F 0 | Payment failed; retry allowed | I |
| AT-04a | Underpaid 9.90 | Inv NEEDS_REVIEW (UNDERPAID); VT 1; F 0 | diff −0.10 | I, E |
| AT-04b | Overpaid 10.10 | Inv NEEDS_REVIEW (OVERPAID); VT 1; F 0 | diff +0.10 | I |
| AT-04c | Late exact (block ts > `expires_at + grace`) | Inv NEEDS_REVIEW (LATE); VT 1; F 0 | Received after expiry | I |
| AT-05 | Same receipt twice / two workers | VT 1; F 1; Inv PAID | no duplicates | I, U |
| AT-06 | Reload / submit timeout | Att 1 recovered; no second attempt; Inv PAID; F 1; signer calls = 1 | Resuming, no prompt | E, I |
| AT-07 | Second transfer after paid | Inv PAID; VT 2 (2nd DUPLICATE_AFTER_PAID); F 1 | exception banner | I, E |
| AT-08a | Non-approved call | Att REJECTED_SPONSORSHIP (SPONSOR_DENIED_CALLDATA); VT 0; F 0 | no ETH fallback | U, I, T |
| AT-08b | Cap exceeded | Att REJECTED_SPONSORSHIP (SPONSOR_CAP_EXCEEDED) | same | U, I, T |
| AT-09 | Wrong token, same symbol | VT 1 UNMATCHED_WRONG_TOKEN (`invoice_id` NULL); Inv unchanged; F 0 | merchant: unmatched | I |
| AT-10 | Wrong chain (31338) | VT 0; Inv unchanged | no change | I, U |
| AT-11 | Wrong sender, exact amount | VT 1 UNMATCHED_WRONG_SENDER; Inv unchanged; F 0 | merchant: unexpected payer | I |
| AT-12 | Wrong destination | VT 1 UNMATCHED_WRONG_DESTINATION via attempt (sim-only); unwatched address: nothing; Inv unchanged | no change | I, U |
| AT-13 | Signing an expired invoice | 410 INVOICE_EXPIRED; Att 0; Inv EXPIRED; raw `/sponsor` → SPONSOR_INVOICE_INACTIVE | Expired, sign disabled | I, E |
| AT-14 | Reorg before threshold | VT 0; Att INCLUDED_* → SUBMITTED; Inv CONFIRMING; F 0 | never Paid | I |
| AT-15 | Sponsorship down | Att stays CREATED; no op submitted; retry works later | Sponsor not reachable + Try again | I, E |
| AT-16 | Budget exhausted | 2nd Att REJECTED_SPONSORSHIP (SPONSOR_BUDGET_EXHAUSTED) | same family | U, I |
| AT-17 | Hash returned, never mined | DROPPED after `valid_until + DROP_MARGIN`; Inv AWAITING_PAYMENT | can try again | I |
| AT-18 | Worker crash mid-txn | all-or-nothing; final VT 1, F 1, PAID | — | I |
| AT-19 | Clock skew ±5 min | judged by block timestamp; same result | countdown uses `serverNow` | U, I |
| AT-20 | UNKNOWN attempt | new attempt blocked until resolved | Checking payment status… | I |
| AT-21 | Double-click / two tabs | Att 1 | second tab resumes | I, E |
| AT-22 | Non-test chain guard | process exits `REFUSING_NON_TEST_CHAIN` | — | U, I |

Invariants after every integration test: ≤ 1 fulfillment per invoice; 0 unless PAID; ≤ 1 unresolved attempt per invoice; buyer ETH = 0.

Fixtures, fault injection, evidence and report templates, risks, security notes and P1 boundary: section 04 §3, §5–§9.

---

## 9. Milestones

Claude's track ≈ **108 h** + 20% buffer. M2 is user-owned (backend) and not in that total.

| M | Name | Owner | h | DoD (short) |
|---|---|---|---|---|
| M0 | Repo, tooling, **API contract (zod)** | Claude | 12 | clean-clone `pnpm test` green; CI; gitleaks clean; contract accepted by user |
| M1 | Contracts + simulator | Claude | 22 | `pnpm sim:up` < 60 s; headless sponsored transfer from 0-ETH counterfactual account; forge green |
| M2 | Backend API + worker | **user-owned (backend)** | user's estimate | passes contract tests + integration AT-01…05, 07, 09–12, 14–20, 22 headless |
| M3 | Mock API + wallet + merchant UI | Claude | 32 | all screens on mock-api, then on user's backend on sim; no key leaves browser |
| M4 | Acceptance matrix green on sim | Claude (needs M2) | 20 | all I/E rows pass 3× in CI; report draft |
| M5 | Base Sepolia integration | Claude + user | 12 | 1 sponsored PAID payment + 1 SPONSOR_DENIED_* rejection, buyer ETH 0, evidence table |
| M6 | Handoff | Claude | 10 | SETUP.md to green `test:int` < 30 min; README, report, 90-s video linked |

M2 task list (user): schema + migrations; routes incl. PATCH signed and POST submit relay; `POST /sponsor` (12 checks, 12 codes, ledger); worker reconciler/scanner/expirer; confirmations + reorg + DROPPED/UNKNOWN; atomic PAID + fulfillment. Claude supplies scenarios, invariants, contract tests and sponsor fixtures. Task-level hours for Claude's milestones: section 04 §4.

### Day 1 (today) checklist
- [ ] Create the repo and pnpm workspace with empty `apps/`, `services/`, `packages/shared`, `packages/mock-api`, `contracts/`, `sim/`, `e2e/`.
- [ ] Add `.gitignore` (`.env*`, `*.key`, `broadcast/`, `*.sqlite`), `.env.example`, gitleaks pre-commit.
- [ ] `forge init contracts`; install the pinned EntryPoint v0.8 package; write DEMOUSD + 1 forge test.
- [ ] Verification spike (≤ 2 h): work through §10, Alto v0.8 gate first. Record in `docs/decisions/0001-aa-stack.md`.
- [ ] Get Base Sepolia ETH from a faucet now (rate limits) into a **fresh test-only deployer key**.
- [ ] Write `packages/shared/src/states.ts` (enums + transition tables + unit test); start the zod API contract and share it with the user.
- [ ] Commit, push, confirm CI runs.

---

## 10. Still to verify

| # | Item | Source | How |
|---|---|---|---|
| V1 | **Alto (+ deterministic deployer image) runs EP v0.8.** If not, set `ENTRYPOINT_VERSION=0.7` / v0.7 address everywhere and record it. | 01 §7 (Day-1 gate) | `sim:up`, send one op |
| V2 | v0.7 address `0x0000000071727De22E5E9d8BAf0edAc6f37da032` is v0.7 | 01 §1 (a) | eth-infinitism `releases/v0.7` tag |
| V3 | SimpleAccountFactory v0.8 address on Base Sepolia | 01 §1 (b) | permissionless.js constant, then `cast code` on 84532 |
| V4 | `samples/VerifyingPaymaster.sol` exists on the v0.8 tag and compiles unchanged | 01 §1 (c) | build in `contracts/` |
| V5 | VerifyingPaymaster v0.8 has `setVerifyingSigner` (else rotation = redeploy) | 01 §4.4 | read source |
| V6 | SimpleAccount v0.8 `execute(address,uint256,bytes)` selector is `0xb61d27f6`; `executeBatch` signature for the deny rule | 01 §4.2 | `cast sig` vs ABI |
| V7 | Current Base `finalized` lag (documented ~15–20 min on OP Stack) | 01 §6 | Base docs / measure |
| V8 | CDP Paymaster accepts EP v0.8 (informational, not used) | 01 §1 (d) | CDP docs |
| V9 | Fee quote locally: Alto supports `pimlico_getUserOperationGasPrice`, else use `eth_maxPriorityFeePerGas` | 01 §5 | call Alto |
| V10 | Wallet gas estimation needs a bundler URL: on testnet, proxy estimation through `services/api` or use a domain-restricted Pimlico key, so the key isn't in the bundle | 01 §5 / 02 §3 | agree with user before M3 |
| V11 | Test-signer provisioning: `VITE_TEST_SIGNER_PK` for sim/e2e/demo vs browser-generated key + `setup:buyer --account` | 03 §1.1 / D11 | confirm with user |
| V12 | Explorer link for a UserOp before the tx hash is known (JiffyScan / BaseScan support on 84532) | 03 §1.3 | check sites |
