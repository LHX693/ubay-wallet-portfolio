# 04 — Testing, Acceptance Matrix, Milestones, Risks & Handoff

> Section of the Ubay Wallet Demo Development Plan (expands PLAN v0.2 §4–§5 and the P1 note). Aligned with DEVELOPMENT_PLAN_v0.3: `services/api` and `services/worker` are user-owned; everything else is built by Claude/subagents.
> Testnet product prototype only. DEMOUSD is fictional (6 decimals, no value). Chains: local sim 31337, Base Sepolia 84532.

## 1. Test strategy at a glance

| Layer | Tool | Runs against | Purpose | Run when |
|---|---|---|---|---|
| Contract unit | `forge test` | in-process EVM | DEMOUSD, VerifyingPaymaster (signature, validUntil/validAfter) | every commit |
| Unit | Vitest | pure TS (`packages/shared`, `packages/mock-api`, apps; `services/*` by the user) | zod contract, state machines, transfer matcher, sponsorship policy (user), amount math, error mapping | every commit |
| Contract | Vitest | `packages/shared` zod schemas vs `packages/mock-api` **and** vs the user's `services/api` | both sides return the same shapes for the same fixtures | every commit |
| Integration | Vitest + `sim/` | anvil + local bundler + local paymaster + SQLite file | API + worker + chain, one scenario per test | every commit (CI, ~3 min) |
| E2E | Playwright (`e2e/`) | full stack on sim, both UIs | buyer and merchant flows, reload/timeout recovery | pre-merge and nightly |
| Testnet | scripted + manual | Base Sepolia 84532 | M5 evidence: 1 sponsored payment and 1 rejected sponsorship | manual, M5 and before handoff |

Rules:
- Every acceptance test asserts **DB row counts** plus the **invoice state**, not only UI text.
- Amounts are integer base units in assertions (`10_000000n` = 10 DEMOUSD). Never use floats.
- Confirmation threshold is config (`CONFIRMATIONS`): sim default `2`, Base Sepolia default `5`. Production would use `FINALITY_MODE=finalized`. This is the **demo/testnet rule** and is not a production finality claim.
- Time is injected (`Clock` interface in `packages/shared`). Tests never call `Date.now()` directly.

## 2. Expanded acceptance matrix

Columns: **Inv** = invoice state; **Att** = attempts (count, final state); **VT** = `verified_transfers` rows; **F** = `fulfillments` rows.
Layer: U = unit, I = integration on sim, E = e2e on sim, T = testnet.
Default fixture `base`: buyer smart account funded 100 DEMOUSD and 0 ETH; invoice 10 DEMOUSD, expiry now + 15 min; paymaster budget 1 ETH-equivalent, per-op cap 0.002 ETH.

### 2.1 Original eight rows

| ID | Original row | Preconditions / fixture | Steps | Expected DB | Expected UI | Layer | Pass evidence |
|---|---|---|---|---|---|---|---|
| AT-01 | Zero ETH, exact payment | `base` | Create invoice → open wallet → review → sign → submit → mine N blocks | Inv PAID; Att 1 INCLUDED_SUCCESS; VT 1 (amount 10000000); F 1 | Wallet: Confirming, then receipt with tx link. Merchant: Paid, expected = verified, diff 0 | I, E, T | Balance snapshots 100→90 / 0→10, buyer ETH still 0, paymaster deposit lower, DB dump, Playwright trace |
| AT-02 | Submitted, not confirmed | `base`, `sim.autoMine=false` | Submit; bundler returns userOpHash; do not mine (or mine fewer than N blocks) | Inv CONFIRMING; Att 1 SUBMITTED (or INCLUDED_SUCCESS below threshold); VT 0 or 1 unconfirmed; F 0 | Checkout "Confirming", never "Paid"; Pay button disabled | I, E | Status API JSON at each block height, screenshot |
| AT-03 | Outer tx ok, inner op fails | `base` + scenario `innerRevert` (token `transfer` reverts, e.g. paused token) | Submit and mine | Inv AWAITING_PAYMENT; Att 1 INCLUDED_REVERTED; VT 0; F 0 | Wallet: "Payment failed — no funds moved"; retry allowed. Merchant: attempt shown as reverted | I | Receipt showing outer `status=1` and `UserOperationEvent.success=false`, DB dump |
| AT-04a | Underpaid 9.90 | `base` + `directTransfer(9_900000)` to invoice address | Transfer, mine N | Inv NEEDS_REVIEW (reason UNDERPAID); VT 1 (9900000); F 0 | Merchant: expected 10.00, verified 9.90, diff −0.10, reason shown | I, E | DB dump, merchant screenshot |
| AT-04b | Overpaid 10.10 | as above with 10_100000 | same | Inv NEEDS_REVIEW (OVERPAID); VT 1; F 0 | diff +0.10 | I | same |
| AT-04c | Late exact payment | `base`, block timestamp advanced past `expires_at + grace` (120 s), then valid transfer | Expire, then transfer, mine N | Inv NEEDS_REVIEW (LATE); VT 1 (LATE); F 0 | Merchant: "Received after expiry" | I | same |
| AT-05 | Same receipt twice / two workers | AT-01 state up to the threshold block | Run two worker instances concurrently plus a replayed webhook trigger | VT 1; F 1; Inv PAID; the second insert hits the unique key and is treated as no-op | No duplicate rows in merchant view | I (+ U for the upsert) | Worker logs showing one `UNIQUE constraint` no-op, row counts |
| AT-06 | Reload / submit timeout | `base` + `bundlerSubmitTimeout` (bundler accepts the op but the HTTP response hangs past the client timeout) | Sign → submit times out → reload browser | Att 1 (recovered, SUBMITTED, then INCLUDED_SUCCESS); no second attempt row; Inv eventually PAID; F 1 | After reload: "Resuming your payment…", no signature prompt, button disabled until resolved | E, I | Playwright trace, attempt count = 1, signer call count = 1 |
| AT-07 | Second genuine transfer after paid | AT-01 complete, then `directTransfer(10_000000)` | Transfer, mine N | Inv stays PAID; VT 2 (2nd classified `DUPLICATE_AFTER_PAID`); F 1 | Merchant: exception banner on 2nd transfer; fulfillment unchanged | I, E | DB dump, screenshot |
| AT-08a | Non-approved call | `base`; wallet build with a debug hook that builds `approve()` or a batch of 2 calls | Request sponsorship | Att 1 REJECTED_SPONSORSHIP (code SPONSOR_DENIED_CALLDATA); VT 0; F 0; Inv AWAITING_PAYMENT | "Ubay can't sponsor this transaction." No ETH fallback prompt | U (forge + policy), I, T | Paymaster response body, buyer ETH unchanged (0) |
| AT-08b | Cap exceeded | `base`, per-op cap set to 1 wei, or inflated gas limits | Request sponsorship | Att REJECTED_SPONSORSHIP (SPONSOR_CAP_EXCEEDED); others as 08a | Same error family, code shown in details | U, I, T | same |

### 2.2 Additional cases

| ID | Case | Fixture / injection | Expected DB | Expected UI | Layer |
|---|---|---|---|---|---|
| AT-09 | Wrong token, same symbol "DEMOUSD" | Deploy `FakeDEMOUSD` (symbol "DEMOUSD", 6 decimals) and transfer 10 to the invoice address | VT 1 classified `UNMATCHED_WRONG_TOKEN` (`invoice_id` NULL, `candidate_invoice_id` = this invoice); Inv AWAITING_PAYMENT (unchanged); F 0 | Checkout: no change. Merchant detail: "Unmatched transfer – wrong token" | I |
| AT-10 | Wrong chain | Second anvil (chainId 31338) running the same contracts; transfer there | VT 0; Inv unchanged | No change | I, U (matcher rejects chainId) |
| AT-11 | Wrong sender | Another account pays the exact 10 to the invoice address | VT 1 classified `UNMATCHED_WRONG_SENDER` (`invoice_id` NULL, `candidate_invoice_id` set); Inv AWAITING_PAYMENT (unchanged); F 0 | Checkout: no change. Merchant detail: "Unmatched transfer – unexpected payer" | I |
| AT-12 | Wrong recipient | Op through this invoice's attempt whose Transfer goes elsewhere (sim-only: built with the policy bypassed), or a direct transfer to another address | Attempt path: VT 1 `UNMATCHED_WRONG_DESTINATION` (`candidate_invoice_id` = this invoice); direct path to an unwatched address: nothing recorded. Inv unchanged (AWAITING_PAYMENT after the attempt resolves); F 0 | No change | I, U |
| AT-13 | Signing an expired invoice | Clock past `expires_at` before "Start attempt" | API 410 `INVOICE_EXPIRED`; Att 0; Inv EXPIRED. A raw op sent to `/sponsor` gets `SPONSOR_INVOICE_INACTIVE` | Wallet: "This invoice expired"; sign disabled | I, E |
| AT-14 | Reorg before threshold | `sim.reorg({depth:2})` after inclusion at height h, confirmations < N | VT 0 (rows are only written at the threshold on the canonical block; no ORPHANED state); Att INCLUDED_* → SUBMITTED (A9); Inv stays CONFIRMING, then follows the re-included outcome or DROPPED → AWAITING_PAYMENT; F 0 | Stays "Confirming"; never shows Paid | I |
| AT-15 | Sponsorship service down | `paymaster.mode='down'` (HTTP 503 or connection refused) | Att stays CREATED (SPONSOR_UNAVAILABLE is retryable); no op submitted; after the service returns, Try again on the same attempt succeeds | "Sponsor not reachable" + Try again. No pay-with-ETH path | I, E |
| AT-16 | Budget exhausted | Paymaster budget = cost of exactly 1 op; run AT-01, then a second invoice | 2nd Att REJECTED_SPONSORSHIP (SPONSOR_BUDGET_EXHAUSTED) | Same error family | U, I |
| AT-17 | Hash returned, op never mined → DROPPED | `bundler.mode='blackhole'` (returns hash, never bundles) | After `now > valid_until + DROP_MARGIN` (60 s) with no receipt → Att DROPPED (`EXPIRED_VALIDITY`); Inv AWAITING_PAYMENT; new attempt allowed | "Payment didn't go through; you can try again" | I |
| AT-18 | Worker crash mid-transaction | Fault hook `worker.crashAfter('verified_transfer_insert')` throws before commit | After restart: either all rows or none from the tx; final VT 1, F 1, Inv PAID; no partial state | No visible glitch | I |
| AT-19 | Clock skew | API clock +5 min vs chain timestamps; worker clock −5 min | Expiry is judged by **block timestamp** of the transfer against `expires_at + grace` (documented rule); same result as with no skew | Countdown uses server time offset | U, I |
| AT-20 | UNKNOWN attempt resolution | Bundler `getUserOperationReceipt` errors repeatedly | Att UNKNOWN; new attempt **blocked** until the worker resolves it on-chain | "Checking payment status…" | I |
| AT-21 | Double-click / two tabs | Two concurrent "Start attempt" calls | Att 1 (second call returns the same attempt; unique partial index on active attempt per invoice) | Second tab shows resume view | I, E |
| AT-22 | Testnet-only guard | Start API with RPC on chainId 1 | Process exits non-zero with `REFUSING_NON_TEST_CHAIN` | n/a | U, I |

### 2.3 Cross-cutting invariants (assert after every integration test)

```ts
// e2e/../helpers/invariants.ts (illustrative)
expect(await db.count('fulfillments', { invoice_id })).toBeLessThanOrEqual(1);
if (inv.state !== 'PAID') expect(await db.count('fulfillments', { invoice_id })).toBe(0);
expect(await db.count('payment_attempts', { invoice_id, resolved_at: null })).toBeLessThanOrEqual(1);
expect(await chain.ethBalance(buyer)).toBe(0n); // buyer never pays gas
```

## 3. Simulator fixture design

Layout:
```
sim/
  docker-compose.yml        # anvil :8545, alto :4337, contracts one-shot; api/worker (user) or mock-api on :8787
  src/
    harness.ts              # startSim(), stopSim(), snapshot/revert, mine(n), reorg()
    faults.ts               # fault-injection switches (HTTP admin on :8099)
    clock.ts                # FakeClock shared with API/worker via env SIM_CLOCK_URL
  scenarios/
    base.ts  exact-payment.ts  inner-revert.ts  underpaid.ts  ...  reorg-before-threshold.ts
```

Scenario shape (one file per AT where useful; scenarios compose):
```ts
// sim/scenarios/reorg-before-threshold.ts (illustrative)
export default defineScenario({
  id: 'AT-14',
  extends: 'base',
  config: { confirmations: 3, autoMine: false },   // override of the sim default (2) for this test
  faults: [],
  async run(ctx) {
    const inv = await ctx.api.createInvoice({ amount: 10_000000n });
    await ctx.wallet.payInvoice(inv.id);        // headless signer, test key
    await ctx.chain.mine(1);
    await ctx.chain.reorg({ depth: 2, dropTxs: 'userOps' });
    await ctx.worker.tick();
  },
  expect: { invoice: 'CONFIRMING', attempts: ['SUBMITTED'], verifiedTransfers: 0, fulfillments: 0 },
});
```

- `base` deploys EntryPoint (v0.8, same as testnet), the SimpleAccount factory, DEMOUSD, FakeDEMOUSD, and the VerifyingPaymaster. It mints 100 DEMOUSD to the buyer's **counterfactual** smart-account address (account not yet deployed, 0 ETH), then takes an anvil `evm_snapshot`. Each test reverts to the snapshot (fast and isolated) and uses a fresh SQLite file.
- Deterministic keys: the anvil default mnemonic plus a fixed buyer test key in `sim/keys.test.json`. That file is marked TEST ONLY and is never used on 84532 with funds.
- Fault injection (`faults.ts`, toggled per test through the admin endpoint or in process):
  - bundler: `normal | blackhole | delayResponse(ms) | errorOnReceipt(n) | rejectAll`
  - paymaster: `normal | down | slow(ms) | capWei | budgetWei`
  - chain: `autoMine on/off`, `mine(n)`, `reorg({depth, dropTxs})`, a second anvil for wrong-chain
  - token: `pause()` on DEMOUSD for inner-revert
  - worker: `crashAfter(step)` hook compiled in only when `NODE_ENV=test`
  - clock: `advance(ms)`, `skew(service, ms)`
- The same scenario files drive Vitest integration tests (`pnpm test:int`) and seed Playwright (`pnpm e2e --scenario AT-06`).

## 4. Milestones and task breakdown

Two tracks. **Claude** (with subagents) builds `packages/shared`, `packages/mock-api`, `apps/wallet`, `apps/merchant`, `contracts/`, `sim/`, `e2e/`. **The user** builds `services/api` (incl. `POST /sponsor`) and `services/worker`. The zod contract in `packages/shared` (M0.6) is the hand-off point: both tracks import it, and `packages/mock-api` lets the UI track run before the backend exists.

Estimates are focused hours for **Claude's track only**: ≈ 108 h plus a 20% buffer. M2 is user-owned and estimated by the user. M4 and M5 need the user's backend for the I/T rows.

### M0 — Repo setup, tooling, API contract (≈ 12 h, Claude)
| # | Task | h |
|---|---|---|
| 0.1 | pnpm workspace, tsconfig base, ESLint/Prettier, `packages/shared` skeleton | 2 |
| 0.2 | Foundry init in `contracts/`, pin solc and EntryPoint v0.8 | 1 |
| 0.3 | Vitest + Playwright configs, `pnpm test`, `test:int`, `e2e` scripts | 2 |
| 0.4 | CI (GitHub Actions): lint, unit, forge, contract tests, integration on sim | 2 |
| 0.5 | `.env.example`, secrets policy, chain guard stub | 1 |
| 0.6 | **API contract** in `packages/shared`: zod schemas for every route in section 02 §3 (requests, responses, error codes, sponsor codes), state enums + transition tables | 4 |
**DoD:** `pnpm i && pnpm test` passes on a clean clone; CI green; no secrets in repo (gitleaks clean); the user has reviewed and accepted the contract.

### M1 — Contracts + simulator (≈ 22 h, Claude)
| # | Task | h |
|---|---|---|
| 1.1 | Confirm the decided stack (SimpleAccount v0.8, Pimlico/Alto, self-hosted VerifyingPaymaster) on 84532; Alto-v0.8 gate; resolve VERIFY items | 3 |
| 1.2 | DEMOUSD (6 dp, owner mint, pausable sim subclass) + FakeDEMOUSD; `setup:buyer` mints 100 DEMOUSD to the counterfactual buyer address | 2 |
| 1.3 | VerifyingPaymaster deploy + forge tests (signature, time window); policy test vectors (allowed/denied ops per sponsor code) as fixtures in `packages/shared` for the user's `/sponsor` tests | 4 |
| 1.4 | `sim/` harness: anvil :8545 + Alto :4337 + contracts via one command; snapshot/revert | 6 |
| 1.5 | Fault injection + FakeClock + reorg helper | 5 |
| 1.6 | Deploy scripts (sim + Base Sepolia), address registry in `packages/shared` | 2 |
**DoD:** `pnpm sim:up` brings the stack up in under 60 s; a headless script sends a sponsored DEMOUSD transfer (first op deploys the account) from a 0-ETH account using a test paymaster signer; forge tests green.

### M2 — Backend API + worker: user-owned (backend)
| # | Task (user) | Spec |
|---|---|---|
| 2.1 | SQLite schema + migrations (unique keys, open-attempt partial index) | 02 §1 |
| 2.2 | Routes: invoices, start/resume attempt, PATCH signed, POST submit (server relay), status | 02 §3 |
| 2.3 | `POST /sponsor` (ERC-7677): 12 checks, 12 codes, `sponsorship_ledger` | 01 §4 |
| 2.4 | Worker: receipts, `UserOperationEvent.success`, Transfer decode, matcher, scanner, expirer | 02 §4 |
| 2.5 | Confirmation and reorg handling, DROPPED/UNKNOWN resolution | 02 §4–§5 |
| 2.6 | Atomic PAID + fulfillment transaction; idempotent upserts | 02 §4 step 9 |
**DoD:** passes the contract tests from M0.6 and the integration tests for AT-01…05, 07, 09–12, 14–20, 22 (scenarios supplied by Claude in `sim/scenarios`) headless.

Claude support for M2 (counted in M4): scenario files, invariant helper, contract tests, reviews on request.

### M3 — Mock API + wallet + merchant UI (≈ 32 h, Claude)
| # | Task | h |
|---|---|---|
| 3.0 | `packages/mock-api`: in-memory implementation of the contract on :8787, with scriptable states (confirming, reverted, dropped, sponsor denied/unavailable, needs review) | 6 |
| 3.1 | Wallet shell: network badge, account address, balances | 4 |
| 3.2 | Payment review screen ("Gas sponsored by Ubay"), local test signer, `/pay/:id#token` link handling | 5 |
| 3.3 | Sponsor → sign → PATCH signed → submit; disabled state, resume-on-reload, error states per code | 6 |
| 3.4 | Receipt with explorer link | 2 |
| 3.5 | Merchant: create invoice, checkout with QR, list, detail (expected/verified/diff, attempts, exception reason) | 7 |
| 3.6 | Testnet disclaimer banner on both apps | 2 |
**DoD:** the happy path and every error screen work against `packages/mock-api`; then against the user's backend on sim; no private key or mnemonic ever leaves the browser (checked in the network tab and in API logs).

### M4 — Acceptance matrix green on sim (≈ 20 h, Claude; needs M2)
| # | Task | h |
|---|---|---|
| 4.1 | Integration scenarios + invariant helper for every I row (used by the user in M2) | 4 |
| 4.2 | Playwright specs for AT-01, 02, 04a, 06, 07, 08a, 13, 15, 21 | 8 |
| 4.3 | Fix pass on flakes; 3 consecutive green CI runs (backend fixes go to the user) | 6 |
| 4.4 | Generate test report draft (template §6) | 2 |
**DoD:** every AT-xx marked I/E passes 3 runs in a row in CI; the report draft lists each ID with its evidence link.

### M5 — Base Sepolia integration (≈ 12 h, Claude + user)
| # | Task | h |
|---|---|---|
| 5.1 | Deploy DEMOUSD + VerifyingPaymaster to 84532; verify on explorer | 3 |
| 5.2 | Fund paymaster deposit with faucet ETH; set small cap and budget; `setup:buyer` mint | 1 |
| 5.3 | Run AT-01 on testnet; capture evidence | 3 |
| 5.4 | Run AT-08a (non-approved call) on testnet; capture rejection | 2 |
| 5.5 | Fill evidence table (§5), commit to `docs/evidence/` | 3 |
**DoD:** one sponsored payment with PAID + 1 fulfillment, and one SPONSOR_DENIED_* rejection with buyer ETH = 0. Both are recorded in the evidence table with explorer URLs.

### M6 — Handoff (≈ 10 h, Claude)
| # | Task | h |
|---|---|---|
| 6.1 | README: what it is / isn't, architecture diagram, quickstart | 3 |
| 6.2 | SETUP.md: sim and testnet env, faucet steps (deployer ETH only), troubleshooting | 2 |
| 6.3 | Final test report | 2 |
| 6.4 | 90-second video: who signed (buyer, local key) → who paid gas (Ubay paymaster, explorer) → why the merchant released (verified transfer + confirmations + single fulfillment) | 3 |
**DoD:** a fresh machine follows SETUP.md to a green `pnpm test:int` in under 30 min; the video, report and evidence are linked from the README.

### Day 1 (today) checklist
- [ ] Create the repo and pnpm workspace with empty `apps/`, `services/`, `packages/shared`, `packages/mock-api`, `contracts/`, `sim/`, `e2e/`.
- [ ] Add `.gitignore` (`.env*`, `*.key`, `broadcast/`, `*.sqlite`), `.env.example`, gitleaks pre-commit.
- [ ] `forge init contracts`; install the pinned EntryPoint v0.8 package; write DEMOUSD + 1 forge test.
- [ ] Verification spike (≤ 2 h): work through the "Still to verify" list (Alto v0.8 gate first). Record results in `docs/decisions/0001-aa-stack.md`.
- [ ] Get Base Sepolia ETH from a faucet now (rate limits) into a **fresh test-only deployer key**.
- [ ] Write `packages/shared/src/states.ts` with the invoice/attempt enums and the allowed-transition table + unit test; start the zod API contract and share it with the user.
- [ ] Commit, push, confirm CI runs.

## 5. Testnet evidence template

Save as `docs/evidence/base-sepolia-YYYY-MM-DD.md`.

| # | Scenario (AT-ID) | userOpHash | Tx hash | Block | Explorer URL | Sponsor gas cost (ETH) | Result (invoice / attempt / VT / F) | Timestamp (UTC) |
|---|---|---|---|---|---|---|---|---|
| 1 | AT-01 sponsored exact payment | `0x…` | `0x…` | 1234567 | https://sepolia.basescan.org/tx/0x… | 0.0000xx | PAID / INCLUDED_SUCCESS / 1 / 1 | 2026-12-__T__:__Z |
| 2 | AT-08a non-approved call | n/a (rejected pre-submit) | n/a | n/a | n/a | 0 | AWAITING_PAYMENT / REJECTED_SPONSORSHIP (SPONSOR_DENIED_CALLDATA) / 0 / 0 | |

Also record: EntryPoint address and version, account factory, paymaster address, DEMOUSD address, bundler provider, `CONFIRMATIONS`, buyer ETH balance before and after (must be 0 / 0), and the commit SHA.

## 6. Test report template

```markdown
# Ubay Wallet — Test Report
Commit: <sha> · Date: <UTC> · Environment: sim (31337) / Base Sepolia (84532)
EntryPoint: <version/address> · Confirmations required: sim <n>, testnet <n>

## Summary
Total: <n> · Passed: <n> · Failed: <n> · Skipped: <n> (reason)

## Results
| ID | Title | Layer | Result | Runs (green/total) | Evidence link | Notes |
|---|---|---|---|---|---|---|
| AT-01 | Zero ETH exact payment | I/E/T | PASS | 3/3 | evidence/… | |

## Invariants
- Max fulfillments per invoice: 1 (checked in <n> tests)
- Buyer ETH spent: 0 wei across all runs

## Known issues / deviations
- …

## Not tested (and why)
- Production finality, mainnet, real funds — out of scope.
```

## 7. Risks and mitigations

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Faucet rate limits / empty faucets | High | Blocks M5 | Request ETH on Day 1 from 2+ faucets; keep the paymaster deposit small; sim-first so only M5 needs ETH |
| Bundler/paymaster provider outage or API change | Med | Blocks M5, flaky demo | Abstract behind `BundlerClient`/`SponsorClient`; keep the local bundler as a fallback; record the video from a known-good run |
| EntryPoint version mismatch (v0.7 vs v0.8) | Med | Ops fail to validate | v0.8 is the decision, v0.7 only if Alto can't run v0.8; one config value in `packages/shared`; startup check reads `supportedEntryPoints` from the bundler and refuses on mismatch; decision record on Day 1 |
| Base Sepolia reorgs / sequencer hiccups | Low–Med | False "Paid" | Confirmation threshold + reorg test AT-14; worker re-verifies the receipt at threshold before commit |
| Key leakage | Med | Testnet funds drained, bad optics | Test-only keys, never reused; `.env` gitignored; gitleaks in CI; deployer key holds ≤ 0.05 test ETH |
| Paymaster drained by abuse of a public demo | Med | Demo dead | Strict calldata policy, per-op cap, global budget, invoice-bound sponsorship, rate limit per IP/account |
| Flaky e2e (timing) | High | Slow CI | Manual mining in sim, FakeClock, poll-with-timeout helpers, no `sleep` |
| Scope creep into P1 (7702, session keys, refunds) | High | Misses handoff | P1 boundary (§9); any P1 work needs M6 done first |
| Ambiguous business rules (wrong sender, late) | Low (decided in v0.3) | Rework | Decided: UNMATCHED_* rows with invoice unchanged; LATE by block timestamp vs `expires_at + grace`; tests AT-04c/AT-09/AT-11 encode it |
| API contract drift between the user's backend and `packages/mock-api` | Med | UI breaks on integration | One zod contract in `packages/shared`, imported by both; contract tests run against both |
| SQLite write contention with 2 workers | Low | AT-05 flake | WAL mode, `BEGIN IMMEDIATE`, unique keys as the final guard |

## 8. Security and compliance notes (demo)

- **Testnet-only guard:** API, worker and deploy scripts read `eth_chainId` at startup and **exit** unless it is `84532` or `31337`. The wallet UI also refuses other chains and shows a blocking error.
  ```ts
  const ALLOWED = new Set([84532, 31337]);
  if (!ALLOWED.has(chainId)) { log.fatal({ chainId }, 'REFUSING_NON_TEST_CHAIN'); process.exit(1); }
  ```
- **No real funds:** DEMOUSD is fictional and has no value; fulfillment unlocks a fictional item only. Both apps show a persistent banner: "Testnet demo. Not a real wallet. Do not send real assets."
- **Non-custodial:** keys are generated and held in the browser (test signer). The backend never receives a private key or mnemonic. Assert this in tests: grep API request logs for `privateKey|mnemonic`, and check that the attempt schema has no such field.
- **Secrets:** `.env` only, never committed; separate keys for deployer, paymaster signer and test buyer; rotate if ever pasted anywhere. Provider API keys are scoped to testnet and domain-restricted when the provider supports it.
- **Sponsorship abuse:** the policy is server-side and contract-side; the client never decides what is sponsored.
- **Disclaimers:** the README states that this is not a production wallet, has no audit and no custody, is not financial software, and that mainnet is out of scope.
- **Logging:** log hashes and IDs, not signatures or full user data. No PII is collected.

## 9. P1 boundary — "not now"

| Item | Why not in P0 | Entry criteria to start |
|---|---|---|
| EIP-7702 (keep an existing EOA address) | Separate account model; provider and network support varies | M6 done; 7702 supported on Base Sepolia by the chosen bundler/paymaster; written design note |
| Session keys for Dream Town | New permission surface; widens the sponsorship policy | M6 done; scoped-permission module chosen; policy tests written first |
| Operator-approved top-ups and refunds | Needs an operator role, approvals UI, and outbound payments | M6 done; NEEDS_REVIEW flow stable; refund design reviewed |
| Also out | Mainnet, real customer funds, VCC issuance, cross-chain | Not planned |

Rule: no P1 branch is merged before M6's DoD is met.
