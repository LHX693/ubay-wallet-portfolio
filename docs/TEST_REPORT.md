# Ubay Wallet: Test Report (local prototype)

> Testnet/local only. DEMOUSD is a fictional token. Every key referenced here is a throwaway test key.
> **Scope:** this report covers the integrated prototype: `@ubay/shared`, `@ubay/brand`, `@ubay/mock-api`
> (the stand-in backend), both apps, contracts and the local simulator. The real backend (`services/api`,
> `services/worker`) is user-owned and was **not** tested here. Nothing ran on Base Sepolia.

Run date: 2026-12-06 (UTC). Every result below comes from a command run on this date in this environment.

## 1. Environment

| | |
|---|---|
| OS | Ubuntu 22.04.5 LTS, Linux 5.15.0-204-generic |
| Node / pnpm | v26.14.0 / 12.25.1 |
| Foundry | forge 1.10.1, anvil 1.10.1 (`~/.foundry/bin`) |
| Bundler | Alto `@pimlico/alto` 0.0.21 (native process, `--safe-mode false`) |
| EntryPoint / account | v0.8 `0x4337084D…f108`, SimpleAccountFactory `0x13E9ed32…5944`, `nonceKey 0n` |
| Toolchain (all packages) | TypeScript 7.0.2, Vitest 5.1.2, Vite 7.3.8, `@types/node` 26.6.11, tsx 4.23.15 |
| Browser | Playwright 1.65.1, Chromium headless shell 1255 (installed without sudo; no missing system deps) |
| Ports | anvil 8545, Alto 4337, wallet 5173, merchant 5174, **API 8788** (8787 is occupied by an unrelated process, which was left alone) |

## 2. Commands and results

| Command | Result |
|---|---|
| `pnpm install` | OK (sim joined the workspace; `msgpackr-extract`/`protobufjs` install scripts explicitly denied, both optional) |
| `pnpm check` | **exit 0**. Covers 7 packages + contracts: |
| ├ `@ubay/shared` check | typecheck OK, **68/68** tests, build OK |
| ├ `@ubay/brand` check | typecheck OK, contrast **58/58** pairs pass |
| ├ `@ubay/mock-api` check | typecheck OK, **34/34** tests |
| ├ `@ubay/wallet` check | typecheck OK, **35 passed / 3 skipped** (the 3 live-mock-API tests need `WALLET_MOCK_API_URL`), build OK |
| ├ `@ubay/merchant` check | typecheck OK, **25/25** tests, build OK |
| ├ `@ubay/sim`, `@ubay/e2e` check | typecheck OK |
| └ `forge test` (contracts) | **17/17** (DemoUSD 2, DeployGuard 6, Sponsored 9) |
| `pnpm e2e` | **5/5 passed** (chain 2 in 34.5 s, mock 3 in 21.5 s); each demo started fresh and stopped cleanly |
| `pnpm --filter @ubay/sim sim:pay-demo` | PASS: buyer 100→90, receiver 0→10, account + owner 0 ETH, paymaster deposit −0.000305654870739 ETH |
| `pnpm --filter @ubay/sim sim:inner-revert` | PASS: outer tx `success`, `UserOperationEvent.success=false`, `ERC20InsufficientBalance`, no DEMOUSD moved |
| `pnpm --filter @ubay/sim sim:pending --hold 5` | PASS: Alto returned the hash, receipt `null` for 5 s with the tx pending, included after mining resumed |
| `pnpm --filter @ubay/sim sim:reorg` | PASS: node receipt gone, block hash at inclusion height changed, balances rolled back, Alto still serves the stale receipt |
| `pnpm --filter @ubay/mock-api smoke:chain` | OK: CONFIRMING 0/2 → 1/2 → 2/2 → PAID, transfer `EXACT 10000000`, one fulfillment |
| `MOCK_CHAIN_ID=1 tsx packages/mock-api/src/main.ts` | exits 1 with `NotTestnetError: chainId 1 is not allowed` |

### e2e specs (`e2e/tests`)

| ID | Layer | What it proves | Result |
|---|---|---|---|
| E2E-1 | real local chain (`pnpm demo`) | Shop → *Use demo buyer* (seeded account) → invoice → *Open in Ubay Wallet* → review shows 10.00 DEMOUSD, "Sponsored by Ubay – you pay 0 ETH" → Sign & Pay → *Submitted* → *Confirming payment… 1/2* (with progressbar) → **Paid** receipt ("you paid 0 ETH"); checkout shows *Paid – Dream Town Lantern unlocked* + unlock code; dashboard row Paid / 10.00 / 10.00 / 0.00 / 1 attempt / *Fictional item unlocked*; API: one fulfillment. On-chain: buyer 100→90 DEMOUSD, receiving address 10, buyer account 0 ETH, tx `status=success`, depth ≥ 2. Wallet headings recorded in order: `Pay Demo Shop → Preparing payment… → Submitted – waiting to be included → Confirming payment… 1/2 → Paid` (nothing paid-like before PAID). API calls: attempts, sponsor stub, sponsor final, PATCH signed ×1, submit ×1. | PASS |
| E2E-2 | real local chain | At *Confirming 1/2* (mining frozen), reload the wallet: same heading, no Sign & Pay button, same userOpHash shown; API still has exactly 1 attempt (same id/hash). After resuming mining it reaches Paid with 1 attempt, 1 fulfillment; across the reload: 1 `sponsor final`, 1 `PATCH signed`, 1 `submit`. | PASS |
| E2E-3a | mock timer (`pnpm demo:mock`) | `underpaid`: wallet *Payment received – merchant is reviewing* (no Paid); checkout *Payment under review*, no unlock; API NEEDS_REVIEW / UNDERPAID, verified 9900000, diff −100000, `fulfillment=null`, 0 fulfillments; dashboard *Needs review*, 9.90, −0.10, not unlocked. | PASS |
| E2E-3b | mock timer | `second_payment`: Paid, then a 2nd transfer classified `DUPLICATE_AFTER_PAID`; invoice stays PAID; exactly 1 fulfillment; dashboard Paid + exception chip; detail shows *Extra payment (flagged)*. | PASS |
| E2E-3c | mock timer | `sponsor_denied`: wallet alert *Payment not sponsored … Nothing was sent and you were not charged.*, `Code: SPONSOR_DENIED_CALLDATA`, only *Back to merchant* (no Try again, no pay-gas-yourself); **no** `PATCH signed`, **no** `/submit`; attempt REJECTED_SPONSORSHIP, invoice AWAITING_PAYMENT. | PASS |

Why mining is paused in E2E-1/2: with 1 s blocks and 2 confirmations, CONFIRMING lasts about 2 s, which is shorter
than the wallet's 3 s status poll, so the wallet can legitimately skip from Submitted to Paid. The specs pause anvil's
interval mining, wait until Alto's bundle tx is in the pool, and mine exactly one block. The UserOperation, the
paymaster signature, the bundler and verification are all real; only block timing is controlled.

### Evidence from the final e2e run (local chain, fresh sim)

| | E2E-1 | E2E-2 |
|---|---|---|
| Invoice | `inv_01M94J6T9WKG2Q3MWV44DVWFWN` | `inv_01M94J7AXYF1PZ9KZG9YDCY508` |
| Attempt | 1 | `att_01M94J7BWERN9N0EYZ5XRVAMRC` (the only one) |
| userOpHash | `0x54c78cd3c7e4eb202d365d0151c98a17d5c6dce189c81a18251048bef0685a9e` | `0xa86b066f0cc442902e449e4bc58dce86f0501088d331714e5ab805e82ed0dac1` |
| Tx hash | `0x4585f45659907c9c87c179149638f14d79674e1f29c037c1965153c885abc847` (block 33) | `0x0daf3b9b19c7c852abc479f0b460ad1b1006bf8f6961b13b2fe1ea3e980b0c43` |
| Buyer account | `0xD69dDE5d97442a60f60B47d17d40996f42c53A0a`: 100 → 90 DEMOUSD, 0 wei ETH | 90 → 80 |
| Receiving address | `0xddef449bad0edfa2b745aae3dcac81b5c2d3b871`: 0 → 10 DEMOUSD | |
| Paymaster | `0xCf7Ed3AccA5a467e9e704C703E8D87F634fB0Fc9` | |
| Demo buyer seed (mint) | `0xd666ad74fc624561a04b1dd665691ffd8c8200f51231311ae84922631e21871d` | |

Mock run: underpaid `inv_01M94J7XAWKVVJ0ECEJA052QQ8`, second_payment `inv_01M94J85812GSGWJXA5KVE65DX`,
sponsor_denied `inv_01M94J8D578Y4KEWQ4SF2K1Z1Z`. Raw evidence: `e2e/reports/{chain,mock}-evidence.json` and
`e2e/reports/results-*.json` (git-ignored, regenerated by `pnpm e2e`). Hashes are from an ephemeral anvil chain
and are not resolvable after `sim:down`.

Sim-script evidence (same session): pay-demo userOp `0xb36df586…8a24`, tx `0xc4783864e4e6b7382f642bdde460c2ca1c712cd78e3ee81d3479c1c1efc632aa`;
inner-revert tx `0x5827e448de76978ec6fd986afe7261f24d8bd8ec05bce98923ae1f2090d7adda`; pending userOp `0x1bc84e7b…2aa8`;
reorg orphaned tx `0x40b7de4375faa6a6d60efa9c9b655e4121eaff1b03c3cdfc022a131e3e89a6bd`; smoke:chain userOp `0xde7c8107…40e4`.

## 3. Acceptance matrix (section 04 AT-xx)

Status: **PASS** = exercised in this session, with the layer named: `unit` (vitest/forge), `sim` (sim scripts against
anvil + Alto, chain behaviour only, no backend), `mock` (`@ubay/mock-api`, the stand-in backend), `e2e` (Playwright
through both UIs). **PARTIAL** = part of the row is exercised; the rest is listed. **NOT YET** = needs the user's real
`services/api` + `services/worker` (SQLite, worker leases, scanner), fault hooks, or Base Sepolia.
A mock PASS means the **stand-in** behaves to spec. It is not evidence for the real backend.

| AT | Scenario | Status | Layer | Evidence / what is missing |
|---|---|---|---|---|
| AT-01 | Zero ETH, exact payment | **PASS** (local chain) | e2e + sim + mock | E2E-1 (tx `0x4585f456…c847`, 100→90 / 0→10, 0 ETH, 1 fulfillment, dashboard diff 0.00); `sim:pay-demo` (paymaster deposit decreased); `smoke:chain`. Screenshots `wallet-review-*`, `wallet-receipt-*`, `merchant-checkout-paid-*`, `merchant-dashboard-*`. **NOT YET:** real backend, Base Sepolia run. |
| AT-02 | Submitted, not confirmed | **PASS** | e2e + sim | E2E-1/2 with mining frozen: wallet *Submitted* / *Confirming 1/2*, checkout *Confirming 1/2*, no unlock, no pay button, API CONFIRMING; `sim:pending` (receipt null, tx pending). Screenshots `wallet-submitted-*`, `wallet-confirming-*`, `merchant-checkout-confirming-*`. |
| AT-03 | Outer tx ok, inner op fails | **PARTIAL** | sim + mock(unit) | `sim:inner-revert`: outer success, event.success=false, no funds moved. Mock scenario `revert` → INCLUDED_REVERTED → AWAITING_PAYMENT, attempt #2 pays (mock-api test). **NOT YET:** real worker on a real inner revert; wallet *Payment failed* screen in e2e. |
| AT-04a | Underpaid 9.90 | **PASS** | e2e (mock) | E2E-3a: NEEDS_REVIEW/UNDERPAID, 9.90 vs 10.00, −0.10, 0 fulfillments. Screenshots `wallet-needs-review-*`, `merchant-invoice-detail-review-*`. **NOT YET:** real direct transfer + real worker. |
| AT-04b | Overpaid 10.10 | **NOT YET** | — | Mock scenario `overpaid` exists, but no test exercised it in this session. |
| AT-04c | Late exact payment | **PASS** | mock (unit) | mock-api test "a late direct transfer moves an EXPIRED invoice to NEEDS_REVIEW (LATE)". UI copy "Received after expiry" (shared copy). **NOT YET:** real worker, block-timestamp rule on chain. |
| AT-05 | Same receipt twice / two workers | **NOT YET** | — | Needs the real worker + SQLite unique keys. |
| AT-06 | Reload / submit timeout | **PARTIAL** | e2e + unit | Reload during CONFIRMING: E2E-2 (1 attempt, 1 signature, same hash). Reload after SIGNED → resubmit without re-signing: wallet unit test "SIGNED (reload): submits the stored op only". **NOT YET:** bundler submit timeout (`bundlerAck:false`) injected end to end. |
| AT-07 | Second transfer after paid | **PASS** | e2e (mock) | E2E-3b: stays PAID, `DUPLICATE_AFTER_PAID`, 1 fulfillment. Screenshots `merchant-dashboard-flagged-*`, `merchant-invoice-detail-extra-payment-*`. **NOT YET:** on-chain second transfer with the real worker. |
| AT-08a | Non-approved call | **PARTIAL** | e2e (mock) + unit | UX path: E2E-3c (scenario-forced `SPONSOR_DENIED_CALLDATA`; no sign, no submit, no ETH fallback); wallet unit tests (`assertSponsored`, no buyer-paid path); forge `test_paymaster_rejectsTamperedOp`. **NOT YET:** a crafted `approve()`/batch op rejected by the real `/sponsor` policy. Screenshot `wallet-error-sponsor-denied-*`. |
| AT-08b | Cap exceeded | **NOT YET** | — | Copy exists and is unit-tested (shared); no cap scenario was run. |
| AT-09 | Wrong token | **PASS** | mock (unit) | mock-api test "wrong sender / token → UNMATCHED_* row, invoice unchanged". **NOT YET:** `FakeDEMOUSD` on chain + real scanner. |
| AT-10 | Wrong chain | **NOT YET** | — | API-level wrong-chain attempt is rejected (mock-api test), but the AT scenario (transfer on a 2nd anvil) was not run. |
| AT-11 | Wrong sender | **PASS** | mock (unit) | Same mock-api test (`UNMATCHED_WRONG_SENDER`, invoice unchanged). **NOT YET:** on chain. |
| AT-12 | Wrong recipient | **NOT YET** | — | Not exercised. |
| AT-13 | Signing an expired invoice | **PASS** | mock (unit) | mock-api tests "refuses attempts with < 60 s left (410)…" and "abandons a CREATED attempt at expiry". **NOT YET:** wallet expired screen in e2e, real API. |
| AT-14 | Reorg before threshold | **PARTIAL** | sim | `sim:reorg`: receipt orphaned, block hash changed, Alto keeps the stale receipt (so the worker must re-check the node). **NOT YET:** backend behaviour (stays CONFIRMING, never PAID) under a reorg. |
| AT-15 | Sponsorship service down | **PASS** | mock + unit | mock-api scenario test `sponsor_unavailable` (attempt stays CREATED, retry pays); wallet unit test "Try again returns to review, then a fresh tap reaches PAID". **NOT YET:** e2e. |
| AT-16 | Budget exhausted | **NOT YET** | — | Copy only. |
| AT-17 | Hash returned, never mined → DROPPED | **NOT YET** | — | `slow` mock scenario stays CONFIRMING; DROPPED after `valid_until` not exercised. |
| AT-18 | Worker crash mid-transaction | **NOT YET** | — | Needs the real worker. |
| AT-19 | Clock skew | **NOT YET** | — | Not exercised. |
| AT-20 | UNKNOWN attempt resolution | **NOT YET** | — | Not exercised. |
| AT-21 | Double-click / two tabs | **PASS** | mock (unit) | mock-api test "one open attempt per invoice: second POST resumes (200 + Attempt-Resumed)"; wallet unit "pay button is never enabled while an attempt is unresolved". **NOT YET:** two-tab e2e. |
| AT-22 | Testnet-only guard | **PASS** | unit + mock | shared `chains.test` (accepts only 31337/84532, refuses mainnet); forge `test_deployRefusesMainnet`; mock API with `MOCK_CHAIN_ID=1` exits 1 (`NotTestnetError`). **NOT YET:** real API started against a chainId-1 RPC. |

Summary: **PASS 11** (AT-01, 02, 04a, 04c, 07, 09, 11, 13, 15, 21, 22; of these only AT-01 and AT-02 are on the real
local chain end to end), **PARTIAL 4** (AT-03, 06, 08a, 14), **NOT YET 10** (AT-04b, 05, 08b, 10, 12, 16, 17, 18, 19, 20).
Nothing ran against the real backend or Base Sepolia.

## 4. Screenshots (`docs/screenshots/`, each at 390 px and 1280 px)

Wallet: `wallet-home`, `wallet-review`, `wallet-submitted`, `wallet-confirming`, `wallet-receipt`,
`wallet-needs-review`, `wallet-error-sponsor-denied`.
Merchant: `merchant-shop`, `merchant-checkout-awaiting` (QR), `merchant-checkout-confirming`, `merchant-checkout-paid`,
`merchant-dashboard`, `merchant-dashboard-flagged`, `merchant-invoice-detail`, `merchant-invoice-detail-review`,
`merchant-invoice-detail-extra-payment`. (16 screens × 2 widths = 32 files; regenerated by `pnpm e2e`.)

Note: full-page captures show the fixed *Demo controls* toggle where it sits in the viewport, so in tall pages it
appears mid-page. In the browser it is pinned bottom-right, and the footer has padding so it covers nothing.

## 5. Visual QA: problems found and fixed

Checked against `docs/design/DESIGN_QA_CHECKLIST.md` blockers (§1–3) and §9 (360/390 px). The e2e specs now assert
**no horizontal scroll** on every wallet screen at 390 px.

| Found (screenshot review) | Fix |
|---|---|
| Wallet home at 390 px: page about 425 px wide; hero `100.00 DEMOUSD` overflowed the card (§9 blocker) | `.ubay-amount--hero` now scales `clamp(lg, 8.5vw, 2xl)` (brand); the wallet renders the unit as `.ubay-amount__unit`; grid children get `min-width: 0` |
| Wallet header wrapped "Ubay Wallet" onto two lines; badge/gear misaligned | Non-wrapping header, brand can't shrink, badge truncates with an ellipsis |
| Mock mode: badge "Local (31337) · offline (mock)" pushed the Ubay mark off-screen (52 px overflow, caught by e2e) | Badge reads "Offline (mock)"; the network name moves to its `title` |
| Review: Network row "Local (31337) (31337)" | `networkName` is now "Local Anvil" (matches the merchant); rows render "Local Anvil (31337)" |
| Review hero: double gap between `10.00` and `DEMOUSD` | Removed the literal space (the unit already has a margin) |
| "you pay 0 / ETH" split across lines | `0&nbsp;ETH` |
| Logo SVG had `role="img"` with an empty label next to the visible "Ubay Wallet" (§8) | `aria-hidden` when it has no title |
| Merchant catalog/checkout used emoji glyphs (🏮 rendered as tofu; checklist §4 forbids emoji) | Letter monogram tiles; emoji removed from the checkout title |
| Checkout PAID showed two check marks ("✓ Paid ✓ – …") | Title is "Paid – <item> unlocked" with the single ✓ icon (spec updated) |
| Audit timeline: "Bundler accepted: SUBMITTED → SUBMITTED" | No-op transitions read "Bundler accepted (still SUBMITTED)" |
| Fixed *Demo controls* toggle covered the footer text at 390 px | Footer gets extra bottom padding when the drawer exists |
| Spec heading "This invoice can no longer be **paid**" violated the only-PAID-says-paid rule (caught by the shared test) | "This invoice is no longer open" (code + PRODUCT_DESIGN.md) |

Blockers §1–3 as seen in the screenshots and e2e assertions: testnet banner on every captured route; no "Paid" before
PAID (asserted with a heading recorder in E2E-1); gas rows read "Sponsored by Ubay – you pay 0 ETH" / "Ubay (sponsor) –
you paid 0 ETH"; the sponsorship error shows "Nothing was sent and you were not charged." with no self-paid fallback.
Not covered: Safari/WebKit, dark-mode screenshots, 360 px and landscape passes, screen-reader and forced-colors checks.

## 6. Known gaps

- Everything marked NOT YET above. Most rows need `services/api` + `services/worker` and the fault hooks from section 04.
- No Base Sepolia run (section 04 §5.3/5.4).
- On a 1 s-block local chain, the wallet's 3 s poll can skip the visible *Confirming x/2* step entirely (correct
  behaviour, but a recording would miss the state). A shorter poll interval in local mode would make demos smoother.
- The mock-mode wallet uses a labelled placeholder account (no chain). Its address is derived deterministically, so
  `pnpm demo:mock` pre-fills it in the shop.
