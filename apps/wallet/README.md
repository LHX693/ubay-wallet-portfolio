# Ubay Wallet (buyer app) — TESTNET ONLY

ERC-4337 smart-wallet demo. **DEMOUSD is a fictional token with no value.** Local anvil (31337) or Base Sepolia (84532) only.

## Run

```bash
pnpm install                       # at repo root
pnpm dev:mock                      # mock API on :8787 (packages/mock-api)
pnpm --filter @ubay/wallet dev     # http://localhost:5173
```

Create an invoice for this wallet's smart account (address is on the home screen) and open the `checkoutUrl`:

```bash
curl -s -X POST http://localhost:8787/invoices \
  -H 'authorization: Bearer demo_merchant_key' -H 'content-type: application/json' \
  -H "idempotency-key: $(uuidgen)" -H 'x-mock-scenario: happy' \
  -d '{"amount":"10000000","buyerAddress":"<smart account address>","ttlSeconds":900}' | jq -r .checkoutUrl
# → http://localhost:5173/pay/inv_...#<checkoutToken>
```

## Configuration (env, `.env.example`)

| Var | Default | Notes |
|---|---|---|
| `VITE_API_URL` | `http://localhost:${API_PORT:-8787}` | Ubay API (`services/api` or `packages/mock-api`). Derived from `API_PORT` in `vite.config.ts` when unset. |
| `VITE_CHAIN` | `local` | `local` (31337) or `baseSepolia` (84532). |
| `VITE_SIM_STATE` | `../../sim/.state/sim.json` when local | Path or inline JSON. Only `chainId`, `rpcUrl`, `bundlerUrl`, `addresses` are embedded in the bundle (never `testKeys`). |
| `VITE_RPC_URL` | sim state / `http://127.0.0.1:8545` / `https://sepolia.base.org` | Node RPC (balances, nonce, code). |
| `VITE_BUNDLER_URL` | local: `http://localhost:4337` (Alto, no key); testnet: `${VITE_API_URL}/bundler` | Used **only** for `eth_estimateUserOperationGas` / `pimlico_getUserOperationGasPrice`. Submission always goes through `POST /attempts/:id/submit`. |
| `VITE_DEMOUSD_ADDRESS`, `VITE_ENTRYPOINT_ADDRESS`, `VITE_SIMPLE_ACCOUNT_FACTORY`, `VITE_PAYMASTER_ADDRESS` | from sim state / EntryPoint v0.8 defaults | |
| `VITE_TEST_SIGNER_PK` | unset (`pnpm demo` sets the seeded demo key) | Fixed throwaway demo key (sim/e2e/recording). Otherwise a key is generated in the browser and stored in `localStorage["ubay.TESTNET_ONLY.throwawaySignerKey.v1"]`. Never sent anywhere. |

**Backend requirement (testnet):** the user's backend must expose a JSON-RPC proxy at `POST ${VITE_API_URL}/bundler` that forwards `eth_estimateUserOperationGas` and `pimlico_getUserOperationGasPrice` (at minimum) to the bundler provider, adding the provider API key server-side. No provider key is ever put in this bundle. If the proxy is absent, the wallet falls back to fixed gas limits.

**Mock mode:** with no chain reachable or no DEMOUSD address configured, the home screen shows balances and (if needed) the smart-account address tagged `MOCK`. Signing still builds a real v0.8 UserOperation, hashes it with `getUserOperationHash` and signs it with the test key offline; the mock API verifies the hash. If sim state is configured, start the mock with `DEMOUSD_ADDRESS=<sim DemoUSD>` so the token check matches.

**Smart-account address:** on the local chain the home screen shows the real counterfactual SimpleAccount address, read via RPC as `factory.getAddress(owner, 0)` on `0x13E9…5944` (fallback: `EntryPoint.getSenderAddress`). Only if no chain is reachable does it show a placeholder tagged `MOCK`; it then retries every 5 s and switches to the real address once the RPC answers.

## Payment flow

`GET /invoices/:id` (terms come only from the API; blocks on chain/token/buyer mismatch or a calldata self-check failure) → tap **Sign & Pay** → `POST /invoices/:id/attempts` (start or resume) → `POST /sponsor` (`mode: stub`) → bundler estimate → `POST /sponsor` (`mode: final`) → sign locally → `PATCH /attempts/:id {event:"signed"}` → `POST /attempts/:id/submit` → poll `GET /invoices/:id/status` (ETag; 3 s backing off to 10 s).

- "Paid" is shown only when the API says `PAID`. Before that: Submitted / Confirming x/N / Checking payment status.
- Reload: SIGNED → server re-submits the same stored op; SUBMITTED/UNKNOWN/INCLUDED → poll; CREATED → review again (a fresh tap is required to sign — section 03 §4).
- Try again only for INCLUDED_REVERTED, DROPPED or SPONSOR_UNAVAILABLE (invoice still open); it returns to the review screen.
- No buyer-paid gas path exists: `buildSignedPaymentOp` and `signAndPay` throw `NoSponsorshipError` without `paymaster` + non-empty `paymasterData`.

## Scripts

```bash
pnpm --filter @ubay/wallet check     # typecheck && test && build
WALLET_MOCK_API_URL=http://127.0.0.1:8787 pnpm --filter @ubay/wallet test   # + live mock-API flow tests
```
