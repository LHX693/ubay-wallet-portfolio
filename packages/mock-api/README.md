# @ubay/mock-api — demo stand-in for services/api + services/worker

> **This is NOT the real backend.** It is an in-memory demo stand-in for the user's `services/api` and
> `services/worker`, so the wallet and merchant UIs can be built and demoed before those exist.
> State is lost on restart, the sponsorship policy is minimal, and there is no SQLite, lease or
> scanner. Testnet/local only; DEMOUSD is fictional.

It serves the **same contract** (`@ubay/shared`) on http://127.0.0.1:`API_PORT` (default 8787; `pnpm demo` uses 8788). Every response is parsed
with the shared zod schema before it is sent, and the tests drive every scenario through the typed client.

```bash
pnpm dev:mock                                  # from the repo root (timer mode)
MOCK_SCENARIO=slow pnpm dev:mock               # default scenario for new invoices
MOCK_SEED=demo pnpm dev:mock                   # start with a week of seeded Demo Shop history (timer mode only)
MOCK_CHAIN=sim pnpm dev:mock                   # chain mode (needs `pnpm --dir sim sim:up`)
pnpm --filter @ubay/mock-api smoke:chain       # scripted end-to-end run in chain mode
```

Seeded merchant API key: `demo_merchant_key` (`Authorization: Bearer demo_merchant_key`). Buyer routes
use the `checkoutToken` from `POST /invoices`. CORS allows http://localhost:5173 and :5174.

## Modes

| | Timer mode (default) | Chain mode (`MOCK_CHAIN=sim`) |
|---|---|---|
| Chain | fake blocks every `MOCK_BLOCK_MS` (1000) or via `POST /__mock/mine` | anvil :8545 + Alto :4337, addresses from `sim/.state/sim.json` (`SIM_STATE_FILE`) |
| `POST /sponsor` | policy checks + fake `paymasterData` | same checks + **real** signature from `@ubay/sim/paymasterSigner` (`signPaymasterData` / `getPaymasterStubData`); final mode needs all gas fields |
| `POST /attempts/:id/submit` | SUBMITTED, then the timer includes it | write-ahead SUBMITTED, then **real `eth_sendUserOperation`** on Alto; `-32501`/AA3x → REJECTED_SPONSORSHIP (502 `SPONSORSHIP_REJECTED`), other rejections → DROPPED, timeout → 202 `bundlerAck:false` |
| Outcome | scenario-driven | poller (`MOCK_POLL_MS`, 1000): `eth_getUserOperationReceipt` on Alto, then the **node's** tx receipt + `UserOperationEvent` (Alto can serve a stale receipt after a reorg), depth ≥ 2 + block-hash re-check, this op's Transfer logs classified → PAID / NEEDS_REVIEW / UNMATCHED_* |
| `/bundler` | 404 | JSON-RPC proxy to Alto for gas estimation and receipt reads (allow-list; `eth_sendUserOperation` is refused: the server relays) |
| `/__mock/mine` | mines fake blocks | `anvil_mine` |

## Scenarios (timer mode)

Selected per invoice at creation from header `X-Mock-Scenario`, else `MOCK_SCENARIO` / `POST /__mock/reset {scenario}`.
The header on a later buyer call (`POST attempts`, `/sponsor`, `/submit`) overrides it for that attempt.

| Scenario | Result |
|---|---|
| `happy` | SUBMITTED/CONFIRMING → included → confirmations 0..N → PAID + one fulfillment `{unlockCode}` |
| `underpaid` / `overpaid` | confirmed transfer of amount ∓ 0.10 → NEEDS_REVIEW (`UNDERPAID` / `OVERPAID`) |
| `late` | confirmed exact transfer with block time after `expiresAt + grace` → NEEDS_REVIEW (`LATE`) |
| `revert` | attempt #1 INCLUDED_REVERTED → AWAITING_PAYMENT; attempt #2 behaves like happy |
| `sponsor_denied` | final `/sponsor` → 403 `SPONSOR_DENIED_CALLDATA`, attempt REJECTED_SPONSORSHIP, invoice unchanged |
| `sponsor_unavailable` | first `/sponsor` per attempt → 503 `SPONSOR_UNAVAILABLE`, attempt stays CREATED; retry succeeds |
| `second_payment` | PAID, then one block later a second exact transfer → `DUPLICATE_AFTER_PAID`, still one fulfillment |
| `slow` | op never included: attempt SUBMITTED, invoice stays CONFIRMING |

Real policy mismatches (sender, token, recipient, amount, calldata shape) are denied in every scenario.

## Demo seed (`MOCK_SEED=demo`, timer mode only)

`pnpm demo:mock` sets `MOCK_SEED=demo` (override with `MOCK_SEED=none`) and `MOCK_SEED_BUYER` to the wallet's demo
account (`sim/.state/demo-buyer-mock.json`), so the dashboard opens populated. Without `MOCK_SEED_BUYER` the buyer is the
merchant app's placeholder `0xb0b0…b0`. Chain mode refuses `MOCK_SEED` (`pnpm demo` never seeds): chain-mode invoices must be real.

`src/seed.ts` builds 14 invoices for "Demo Shop", created over the 7 days before startup, with the shop's fictional
items (Dream Town Lantern 10.00, Golden Badge 2.50, Old Town Key 25.00 DEMOUSD) and shop-style `externalRef`s:

| Case | Invoice | Evidence |
|---|---|---|
| Paid ×4 | PAID | attempt → sponsored → signed → submitted → included → 2/2 → EXACT transfer + one fulfillment (unlock code) |
| Paid after sponsorship rejected | PAID | attempt #1 REJECTED_SPONSORSHIP (`SPONSOR_DENIED_CALLDATA`), attempt #2 paid |
| Paid after revert | PAID | attempt #1 INCLUDED_REVERTED (invoice back to AWAITING_PAYMENT), attempt #2 paid |
| Second payment | PAID | EXACT, then 26 min later a direct exact transfer → DUPLICATE_AFTER_PAID; still one fulfillment |
| Wrong token | PAID | 3 h after payment, a transfer of another token to the receiving address → UNMATCHED_WRONG_TOKEN (invoice unchanged) |
| Underpaid / Overpaid | NEEDS_REVIEW | direct transfer (address scan) of 9.90 / 10.10 → UNDERPAID / OVERPAID, no fulfillment |
| Late | NEEDS_REVIEW | expired unpaid, then an exact direct transfer 14 min later → EXPIRED → NEEDS_REVIEW (LATE) |
| Expired | EXPIRED | no attempt, no transfer |
| Confirming | CONFIRMING | submitted 2 min before startup; held until startup + 20 s, then the block timer includes and confirms it → PAID |
| Awaiting ×2 | AWAITING_PAYMENT | created minutes before startup, TTL 1 h: pay them from the wallet (`pnpm demo:mock` prints the links) |

Everything goes through the store's own methods on a back-dated clock, so states, audit trail and invariants match a
live invoice. Ids, hashes, addresses, checkout tokens and unlock codes come from a fixed seed (`ubay-demo-seed-v1`):
the same start time gives the same data. Seeded hashes and addresses start with `0x5eed` (obviously fake, lowercase);
seeded userOp hashes are not the v0.8 hash of the stored op (the hash check is skipped while seeding only). No keys.
`POST /__mock/reset {"seed":"demo"}` reseeds at the current time; a plain reset stays empty.

## Mock-only controls (not part of the contract)

| Route | Body | Does |
|---|---|---|
| `GET /__mock/state` | — | dump (invoices with scenario + checkout token, transfers, counts) |
| `POST /__mock/reset` | `{scenario?, seed?: "demo"}` | clear everything, set the default scenario; `seed` reseeds the demo history (timer mode) |
| `POST /__mock/mine` | `{blocks?}` | mine blocks |
| `POST /__mock/time` | `{advanceSeconds}` | move the mock clock forward (expiry, late) |
| `POST /__mock/transfer` | `{invoiceId, amount?, from?, token?, to?, late?}` | timer mode: a confirmed direct transfer (scanner path), e.g. wrong sender → `UNMATCHED_WRONG_SENDER` |

Env: `API_PORT`, `API_HOST`, `MOCK_SCENARIO`, `MOCK_SEED` (`demo` | `none`), `MOCK_SEED_BUYER`, `MOCK_CHAIN`, `MOCK_CHAIN_ID` (31337 | 84532, timer mode),
`MOCK_BLOCK_MS`, `MOCK_POLL_MS`, `MOCK_VERIFY_USEROP_HASH=0` (skip the v0.8 hash check), `CONFIRMATIONS`,
`ENTRYPOINT_ADDRESS`, `DEMOUSD_ADDRESS`, `PAYMASTER_ADDRESS`, `MERCHANT_API_KEY`, `WALLET_BASE_URL`, `CORS_ORIGINS`, `SIM_STATE_FILE`.
