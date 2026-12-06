# 01 — On-chain, Smart Account, Bundler & Paymaster (Sponsorship)

Scope: everything that touches the chain for P0. Contracts live in `contracts/` (Foundry), the sponsorship policy in `services/api`, outcome polling in `services/worker`, the local stack in `sim/`. Shared enums and zod schemas live in `packages/shared`. Client and server use viem and permissionless.js.

> Aligned with DEVELOPMENT_PLAN_v0.3 (Decisions table). `services/api` (incl. `POST /sponsor`) and `services/worker` are written by the user; this section describes the behaviour they must implement. Where this file and section 02 overlap (ledger, attempt states, timeouts), section 02 is authoritative.

Research date: 2026-12-05. Anything marked **VERIFY** was not confirmed from a primary source and must be checked on day 1 of Milestone 1.

## 1. Stack decisions

| Concern | Decision | Why |
|---|---|---|
| EntryPoint | **v0.8** at `0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108` (same address on every chain, CREATE2) | Native EIP-7702 support, which P1 needs, so we avoid migrating later. Pimlico supports v0.8 on Base Sepolia for both bundler and verifying paymaster. |
| Fallback EntryPoint | v0.7 at `0x0000000071727De22E5E9d8BAf0edAc6f37da032` | Used only if the local bundler (Alto) cannot run v0.8 (gate in §7). Address and version are config (`ENTRYPOINT_ADDRESS`, `ENTRYPOINT_VERSION`) and are never forked in code. |
| Smart account | **SimpleAccount (eth-infinitism) v0.8** via `toSimpleSmartAccount({ entryPoint: { address, version: "0.8" } })` | Smallest audited reference account. It exposes exactly `execute(dest, value, func)` and `executeBatch(...)`, so the policy decoder in §4 is trivial. It has a single ECDSA owner, which suits a local test signer. Kernel and Safe add modules and validators the policy would have to reason about. Coinbase Smart Wallet ties us to passkeys and CDP tooling. |
| Bundler (testnet) | **Pimlico** `https://api.pimlico.io/v2/84532/rpc?apikey=…` | Base Sepolia 84532 is listed, and the bundler supports EP v0.6, v0.7, v0.8 and v0.9. |
| Bundler (local) | **Alto** (Pimlico's open-source bundler, npm `@pimlico/alto`) as a native local process against anvil | The bundler is the same code as testnet. |
| Paymaster | **Self-hosted VerifyingPaymaster contract + signer in `services/api`** (see §4) | Full control of the policy, the same code path on the simulator and on testnet, and auditable deny reasons. |
| Alternative paymaster (not chosen) | Pimlico verifying paymaster with dashboard sponsorship policies; CDP Paymaster (Base Sepolia supported, contract allowlist) | Dashboard policies cannot check "to == this invoice's receiving address and amount == invoice amount". They allowlist contracts and functions, not per-invoice arguments. |

Sources:
- EP v0.8 address: https://raw.githubusercontent.com/eth-infinitism/account-abstraction/develop/README.md, https://erc4337.mirror.xyz/TQ5ctZl5Lx2cernjq7FvrNDS222WT_w9wS3GuHu1g6U
- Pimlico chain/EP matrix: https://docs.pimlico.io/guides/supported-chains (fetched 2026-12-05: Base Sepolia bundler V06–V09 ✅; verifying paymaster V06–V08 ✅, V09 ❌)
- SimpleAccount in permissionless: https://docs.pimlico.io/references/permissionless/reference/accounts/toSimpleSmartAccount (default EP is 0.7, so 0.8 must be passed explicitly)
- CDP Paymaster: https://docs.cdp.coinbase.com/paymaster/faqs, https://docs.cdp.coinbase.com/paymaster/introduction/quickstart
- Alto local: https://docs.pimlico.io/guides/how-to/testing/docker (we run the same Alto from npm as a native process instead of Docker; see §7)

**VERIFY:**
- (a) The v0.7 address `0x0000000071727De22E5E9d8BAf0edAc6f37da032` was not labelled "v0.7" in a primary source during this research. Confirm it from the eth-infinitism `releases/v0.7` tag.
- (b) The SimpleAccountFactory v0.8 address on Base Sepolia. Read it from the permissionless.js source constant, then `cast code` it on 84532.
- (c) That the eth-infinitism `samples/VerifyingPaymaster.sol` exists on the v0.8 tag and compiles unchanged.
- (d) Whether CDP Paymaster accepts EP v0.8. This is not used, so the check is informational only.

## 2. DEMOUSD token (`contracts/src/DemoUSD.sol`)

- OpenZeppelin `ERC20` + `ERC20Permit` is not needed in P0, so it is `ERC20` + `Ownable`. Name "Demo USD", symbol `DEMOUSD`, **decimals = 6**, so 10 DEMOUSD = `10_000_000` base units. The DB stores amounts as integer strings, never floats.
- `mint(address to, uint256 amt) onlyOwner`. The owner is the `DEPLOYER` key, which never leaves `contracts/.env` and CI secrets.
- No public `faucet()` in P0. Only the owner can mint.
- Deployment: run `forge script script/Deploy.s.sol --rpc-url $BASE_SEPOLIA_RPC_URL --broadcast --verify`. The script deploys DemoUSD and VerifyingPaymaster(EP, `SPONSOR_SIGNER_ADDRESS`), then calls `paymaster.deposit{value: PAYMASTER_DEPOSIT_WEI}()` and `addStake` (stake is only needed if the bundler requires it for paymasters that access storage; a VerifyingPaymaster does not). It writes the addresses to `contracts/deployments/84532.json`, which `packages/shared` imports.

**The buyer gets 100 DEMOUSD with 0 ETH (decided).**

1. The buyer's smart-account address is computed **before deployment** with `toSimpleSmartAccount(...).address` (equivalently `getSenderAddress` / `factory.getAddress(owner, 0)`) and stored on the buyer record; the merchant uses it as `buyerAddress` when creating invoices.
2. A setup script (`contracts/script/SetupBuyer.s.sol`, wrapped by `pnpm setup:buyer`) runs `DemoUSD.mint(buyerCounterfactualAddr, 100e6)` from the deployer. ERC-20 tokens can be sent to an undeployed address.
3. The **first payment UserOperation** carries `factory` + `factoryData` (`createAccount(owner, salt=0)`), so it deploys the account and pays the invoice in one op. The paymaster sponsors it (policy check 9).

No faucet or onboarding op is ever sponsored. The only sponsored shape is the invoice payment in §4.

## 3. Receiving addresses per invoice

- **Decision:** a BIP-32 derivation from a merchant **xpub** (`MERCHANT_XPUB`, path `m/44'/60'/0'/0/i`). The derivation index `i = invoice.seq`, a monotonic integer from SQLite with a UNIQUE constraint on `(chain_id, receiving_address)`. Derive with `@scure/bip32` `HDKey.fromExtendedKey(xpub).deriveChild(0).deriveChild(i)`, then compute the address with viem `publicKeyToAddress`.
- `services/api` holds **only the xpub**. The xprv/mnemonic stays offline (`MERCHANT_MNEMONIC` exists only in `sim/` for tests that sweep funds).
- **Why the merchant never needs ETH in P0.** Receiving an ERC-20 costs the recipient nothing. The buyer's op calls `transfer`, the sponsor pays the gas, and the receiving address is a plain EOA that never signs anything. Fulfillment is a DB write. Sweeping collected DEMOUSD is out of scope for P0. If it is ever needed, it could be another sponsored op from a merchant smart account.
- Unique addresses let the worker match transfers by `to` alone, even for late or duplicate payments (§3 of the plan), with no memo field.

## 4. Sponsorship policy (core)

### 4.1 Decision: self-hosted verifying-paymaster signer

`POST /sponsor` in `services/api` implements the ERC-7677 methods `pm_getPaymasterStubData` and `pm_getPaymasterData`, exposed as JSON-RPC at `/paymaster/rpc` so permissionless's `paymaster:` option can call it directly. `POST /sponsor` is the internal/REST alias used by tests.

The service checks the op against the invoice, then signs `getHash(userOp, validUntil, validAfter)` with `SPONSOR_SIGNER_PK`. The on-chain VerifyingPaymaster only checks that signature and the time window, so **all policy lives in TypeScript and is unit-testable**.

Rejected alternative: provider dashboard policies. They can't bind to per-invoice arguments, they differ between the simulator and testnet, and their deny reasons are opaque.

### 4.2 Checks (in order, all must pass)

Input: `{ invoiceId, attemptId, userOperation }`.

1. **Sender:** `userOp.sender == invoice.buyer_address` (checksummed compare).
2. **CallData shape:** decode with viem `decodeFunctionData(SimpleAccountAbi)`. The function must be `execute` (selector `0xb61d27f6`). `executeBatch` is rejected, and so is any other selector (the account has no delegatecall path, and any unknown selector is rejected outright).
3. **Value:** `value == 0n`.
4. **Inner call:** `dest == invoice.token` and `func` decodes with `erc20Abi` to exactly `transfer(to, amount)`, with no trailing bytes (re-encode and byte-compare to `func`).
5. **Recipient:** `to == invoice.receiving_address`.
6. **Amount:** `amount == BigInt(invoice.amount)`.
7. **Invoice live:** `state == AWAITING_PAYMENT` and `now < expires_at - SPONSOR_EXPIRY_SKEW_S`.
8. **One in-flight:** this `attemptId` is the invoice's only unresolved attempt and is in `CREATED`. The DB enforces it with section 02's `one_open_attempt_per_invoice` index: `UNIQUE(invoice_id) WHERE resolved_at IS NULL`.
9. **Initcode:** if `factory` is set, it must equal `SIMPLE_ACCOUNT_FACTORY` and `factoryData` must equal `createAccount(buyer.owner, 0)`.
10. **Per-op cap.** Define

    ```
    maxCost = maxFeePerGas × (preVerificationGas + verificationGasLimit + callGasLimit
              + paymasterVerificationGasLimit + paymasterPostOpGasLimit)
    ```

    The rule is `maxCost <= SPONSOR_MAX_WEI_PER_OP`. The service also checks `maxFeePerGas <= SPONSOR_MAX_FEE_PER_GAS_WEI`, which stops a client from inflating the fee to drain the budget.
11. **Global budget:** in one SQLite `BEGIN IMMEDIATE` transaction, compute `spent = SUM(COALESCE(actual_cost_wei, max_cost_wei)) FROM sponsorship_ledger WHERE decision='APPROVED'`. If `spent + maxCost <= SPONSOR_BUDGET_WEI`, insert an `APPROVED` row (`attempt_id`, `invoice_id`, `sender`, `op_nonce`, `request_hash`, `max_cost_wei = maxCost`, `valid_after`, `valid_until`). The row is keyed by `UNIQUE(attempt_id, request_hash)`, not by `userOpHash`: the hash covers `paymasterData`, so it does not exist yet. The worker later sets `actual_cost_wei` from the `UserOperationEvent.actualGasCost`, or to `'0'` when the attempt resolves without inclusion (DROPPED, REJECTED_SPONSORSHIP), which releases the reservation.
12. **Window:** `validAfter = now - 30s`, `validUntil = min(now + SPONSOR_VALIDITY_S (default 600 s = 10 min), invoice.expires_at + grace)` (grace = 120 s). Because `validUntil <= expires_at + grace`, a sponsored op can never land late (see section 02 §5–§6).

Denials are recorded too: an `APPROVED`/`DENIED` row with `deny_code` is written for every `pm_getPaymasterData` decision, and the attempt moves to `REJECTED_SPONSORSHIP` (A2) except for `SPONSOR_ATTEMPT_IN_FLIGHT` and `SPONSOR_UNAVAILABLE`.

`pm_getPaymasterStubData` runs checks 1–9 and returns a dummy signature, so gas estimation works without reserving budget. `pm_getPaymasterData` runs all checks, reserves budget, signs, and writes the `APPROVED` `sponsorship_ledger` row. **The attempt stays `CREATED`.** It moves to `SIGNED` only on `PATCH /attempts/:id {event:"signed"}` (section 02, A3), which checks the signed op's `paymaster`/`paymasterData`, sender, nonce and callData against that APPROVED ledger row and rejects with 422 `SPONSORSHIP_NOT_APPROVED` if there is none.

Illustrative core:

```ts
const { functionName, args } = decodeFunctionData({ abi: simpleAccountAbi, data: op.callData });
if (functionName !== "execute") deny("SPONSOR_DENIED_CALLDATA");
const [dest, value, func] = args;
if (value !== 0n) deny("SPONSOR_DENIED_VALUE");
const inner = decodeFunctionData({ abi: erc20Abi, data: func });
if (inner.functionName !== "transfer" || encodeFunctionData({ abi: erc20Abi, ...inner }) !== func)
  deny("SPONSOR_DENIED_CALLDATA");
```

### 4.3 Reject reasons (`packages/shared/src/sponsor.ts`)

| Code | HTTP / JSON-RPC | Trigger | Attempt state | UI message |
|---|---|---|---|---|
| `SPONSOR_DENIED_SENDER` | 403 / -32001 | check 1 | REJECTED_SPONSORSHIP | "This wallet isn't the expected payer." |
| `SPONSOR_DENIED_CALLDATA` | 403 / -32002 | checks 2, 4, batch, unknown selector, trailing bytes | REJECTED_SPONSORSHIP | "Only the quoted payment can be sponsored." |
| `SPONSOR_DENIED_VALUE` | 403 / -32003 | check 3 | REJECTED_SPONSORSHIP | same as above |
| `SPONSOR_DENIED_TOKEN` | 403 / -32004 | `dest != invoice.token` | REJECTED_SPONSORSHIP | same as above |
| `SPONSOR_DENIED_RECIPIENT` | 403 / -32005 | check 5 | REJECTED_SPONSORSHIP | same as above |
| `SPONSOR_DENIED_AMOUNT` | 403 / -32006 | check 6 | REJECTED_SPONSORSHIP | same as above |
| `SPONSOR_DENIED_INITCODE` | 403 / -32007 | check 9 | REJECTED_SPONSORSHIP | same as above |
| `SPONSOR_INVOICE_INACTIVE` | 409 / -32010 | check 7 (paid, expired, needs review) | REJECTED_SPONSORSHIP | "This invoice can no longer be paid." |
| `SPONSOR_ATTEMPT_IN_FLIGHT` | 409 / -32011 | check 8 | unchanged; the UI resumes the existing attempt | "A payment is already in progress." |
| `SPONSOR_CAP_EXCEEDED` | 422 / -32020 | check 10 | REJECTED_SPONSORSHIP | "Network fees are too high to sponsor right now." |
| `SPONSOR_BUDGET_EXHAUSTED` | 503 / -32021 | check 11 | REJECTED_SPONSORSHIP | "Sponsorship budget is used up for this demo." |
| `SPONSOR_UNAVAILABLE` | 503 / -32030 | signer key missing, DB locked, paymaster deposit < `SPONSOR_MIN_DEPOSIT_WEI`, RPC down | CREATED (retryable) | "Sponsorship is temporarily unavailable." |

**Hard rule: no buyer-paid fallback.** The wallet always builds ops with the paymaster attached. If sponsorship fails, the wallet shows the error and a Retry button that repeats the same sponsored path. It never offers "pay gas yourself", and it never sends an op without `paymaster`. The buyer has 0 ETH anyway, but the rule is enforced in code: `buildPaymentOp()` throws if `paymaster` is undefined. A unit test and an e2e test (acceptance row "Nonapproved call or cap exceeded") assert this.

### 4.4 Paymaster operations

- Fund the deposit with `PAYMASTER_DEPOSIT_WEI` (for example 0.05 Base Sepolia ETH) from the deployer.
- The worker alerts when `EntryPoint.balanceOf(paymaster) < SPONSOR_MIN_DEPOSIT_WEI`. Below that threshold `/sponsor` returns `SPONSOR_UNAVAILABLE`.
- To rotate the signer, call `VerifyingPaymaster.setVerifyingSigner`. **VERIFY** that this exists on the v0.8 sample (some versions have an immutable signer, in which case rotation means redeploying the paymaster).

## 5. UserOperation lifecycle

Wallet-side (`apps/wallet`) with permissionless `createSmartAccountClient({ account, bundlerTransport, paymaster })`:

The bundler transport is used here only for gas estimation and fee quotes; the **send** goes through `services/api` (step 8).

1. **Build.** `POST /invoices/:id/attempts` returns `attemptId` plus the invoice terms. The client encodes `execute(token, 0, transfer(receivingAddress, amount))`. If the account is not deployed yet, the op also carries `factory`/`factoryData`.
2. **Nonce.** `nonce = EntryPoint.getNonce(sender, key=0)`. The key is 0 in P0, because ops are strictly sequential.
3. **Stub.** `pm_getPaymasterStubData` returns dummy paymaster fields with realistic sizes.
4. **Estimate.** Call `eth_estimateUserOperationGas` on the bundler, and take fees from `pimlico_getUserOperationGasPrice` (or from `eth_maxPriorityFeePerGas` locally).
5. **Final sponsorship.** `pm_getPaymasterData` runs the full policy, writes an `APPROVED` `sponsorship_ledger` row and returns signed `paymasterData`. The attempt stays `CREATED`.
6. **Sign locally.** The test signer signs `getUserOperationHash(op, EP, chainId)`. The private key never leaves the browser. The API receives only the signed op.
7. **Persist before sending.** `PATCH /attempts/:id {event:"signed", userOp, userOpHash}` stores the full signed op JSON and `userOpHash` **before** any bundler call. The API recomputes the hash and checks the op against the APPROVED ledger row; the attempt moves to `SIGNED`.
8. **Send (server relay).** The wallet calls `POST /attempts/:id/submit`. The API commits `SUBMITTED` (invoice → `CONFIRMING`) and then calls `eth_sendUserOperation(op, EP)` on the bundler.

Outcome (worker):

- Poll `eth_getUserOperationReceipt(userOpHash)`. When it returns non-null, read `receipt.success`, `actualGasCost` and `receipt.receipt.transactionHash`/`blockNumber`. `success == true` maps to `INCLUDED_SUCCESS` and `false` to `INCLUDED_REVERTED`.
- Cross-check independently through the node RPC (not the bundler). Fetch the tx receipt and find the EntryPoint `UserOperationEvent(userOpHash indexed, sender indexed, paymaster indexed, nonce, success, actualGasCost, actualGasUsed)` with a matching hash. Its `success` is authoritative. Then find the DEMOUSD `Transfer(sender, receivingAddress, amount)` log in the same tx; it goes to the reconciliation section.
- **Why outer tx status is insufficient.** The bundler's `handleOps` tx succeeds even when the inner `execute` reverts. The EntryPoint catches the revert, emits `UserOperationRevertReason`, and still charges the paymaster. So `receipt.status == 1` proves nothing about the payment.
- **Idempotent resubmission.** `userOpHash` covers every field plus EP and chainId, and the nonce is consumed only on inclusion. Re-sending the **same stored signed op** after a timeout or reload therefore cannot double-pay. The bundler either returns the same hash (already in mempool), returns "already known" or "AA25 invalid account nonce" (already included, so poll the receipt), or accepts it again (dropped earlier). The UI never re-signs while an attempt is `SUBMITTED`/`UNKNOWN`. A new signature (new attempt) is allowed only after the old op is resolved as `INCLUDED_REVERTED`, `DROPPED` (receipt still null after `now > validUntil + DROP_MARGIN_S`, default 60 s; see section 02 §4–§5), or `REJECTED_SPONSORSHIP`.
- `UNKNOWN` means the bundler call errored or timed out without a hash. Resolve it by computing `userOpHash` locally from the stored op and polling.

## 6. Confirmation and finality

| Env | Rule (config) | Default |
|---|---|---|
| Simulator | `head - inclusionBlock + 1 >= CONFIRMATIONS` | 2 |
| Base Sepolia (P0) | `head - inclusionBlock + 1 >= CONFIRMATIONS` on the L2 `latest` head | 5 blocks (~10 s at a 2 s block time) |
| Production (documented, not built) | the inclusion block is `<= eth_getBlockByNumber("finalized")`, meaning the L2 block is derived from L1 data that is finalized on L1 | `FINALITY_MODE=finalized` (~15–20 min on OP Stack, **VERIFY** current Base figure) |

Implementation: `FINALITY_MODE = depth | safe | finalized`. Only `depth` is used in P0, and the other two are one-line switches on the block tag.

Reorg handling. On every confirmation check the worker:

- re-fetches the tx receipt by hash, and
- compares `block.hash` at `inclusionBlock` with the stored `blockHash`.

If the receipt is missing or the hash has changed, the attempt goes back from `INCLUDED_*` to `SUBMITTED` (section 02, A9), the invoice stays `CONFIRMING`, no fulfillment happens, and the worker resumes polling `eth_getUserOperationReceipt`, because the op may be re-included in a new block. No `verified_transfers` row exists yet at this point: rows are written only once the threshold is met on the current canonical block hash, so there is no `ORPHANED` state. The dedup key `(chain_id, tx_hash, log_index)` applies to whatever is recorded after the threshold.

## 7. Local simulator (`sim/`)

Native local processes, no Docker. `pnpm sim:up` (from the repo root, or `pnpm --filter @ubay/sim sim:up`) runs `sim/scripts/up.ts`, which:

- starts `anvil --chain-id 31337 --block-time 1` on :8545 (Foundry from `~/.foundry/bin` or `PATH`);
- runs `forge script contracts/script/Deploy.s.sol` against it. The script deploys EP v0.8 and SimpleAccountFactory at their canonical CREATE2 addresses through the deterministic deployer (same addresses and code as Base Sepolia), then DemoUSD and VerifyingPaymaster, and funds the paymaster deposit (10 ETH). Testnet deploys use `contracts/script/DeployBaseSepolia.s.sol` instead;
- starts Alto (`@pimlico/alto` 0.0.21 from npm) on :4337: `--entrypoints 0x4337…f108 --rpc-url http://127.0.0.1:8545 --safe-mode false --enable-debug-endpoints true`, with anvil test keys as executor/utility;
- writes `sim/.state/sim.json` (URLs, addresses, TEST keys; git-ignored). `pnpm sim:down` stops both processes.

`pnpm --filter @ubay/sim seed-buyer --account <addr>` (or `--owner-pk <hex>`) mints 100 DEMOUSD to a counterfactual buyer account. `pnpm demo` does all of this plus the API and both apps (see the root README).

The user-owned `api` and `worker` run against the same sim with the API on `API_PORT` (default 8787; the demo uses 8788). The paymaster is our own signer (`@ubay/sim/paymasterSigner`), the same as on testnet. UI work before the backend exists runs against `packages/mock-api` with `MOCK_CHAIN=sim`.

**Day-1 gate:** passed. Alto 0.0.21 runs EP v0.8 on anvil (`pnpm --filter @ubay/sim sim:pay-demo`), so `ENTRYPOINT_VERSION=0.8` stays.

Failure injection, exposed as `sim/scripts/*` and called from `e2e/`:

| Mode | Mechanism |
|---|---|
| Inner op revert (outer tx OK) | Mint 0 to the buyer, or set `DemoUSD.setPaused(true)` (a sim-only `SimDemoUSD` subclass), so `transfer` reverts inside `execute`. |
| Dropped op | Stop or restart the `alto` process after `eth_sendUserOperation` (Alto's mempool is in-memory), or use `evm_setAutomine false` plus a validUntil expiry. |
| Delayed inclusion | `evm_setAutomine false` / `evm_setIntervalMining 0`, then `evm_mine` on demand from the test. |
| Reorg | `id = evm_snapshot` before inclusion, include and confirm 1 block, then `evm_revert id` and mine empty blocks (or re-include in a different block). The test asserts the invoice is not marked Paid. |
| Sponsorship unavailable | Stop the api's signer (env flag `SIM_SPONSOR_DOWN=1`), or drain the deposit with `anvil_setBalance` plus a withdraw. |
| Budget/cap | Set `SPONSOR_BUDGET_WEI` tiny, or submit with `maxFeePerGas` above the cap. |
| Duplicate/second transfer | The deployer mints to a second account, which sends a direct `transfer` to the receiving address. |

## 8. `.env.example` (key names only)

```
# chain
CHAIN_ID=
BASE_SEPOLIA_RPC_URL=
ENTRYPOINT_ADDRESS=
ENTRYPOINT_VERSION=
SIMPLE_ACCOUNT_FACTORY=
DEMOUSD_ADDRESS=
PAYMASTER_ADDRESS=
BLOCK_EXPLORER_URL=
# bundler
BUNDLER_RPC_URL=
PIMLICO_API_KEY=
# sponsorship (services/api)
SPONSOR_SIGNER_PK=
SPONSOR_SIGNER_ADDRESS=
SPONSOR_MAX_WEI_PER_OP=
SPONSOR_MAX_FEE_PER_GAS_WEI=
SPONSOR_BUDGET_WEI=
SPONSOR_MIN_DEPOSIT_WEI=
SPONSOR_VALIDITY_S=          # default 600 (validUntil = min(now+600, expires_at+grace))
SPONSOR_EXPIRY_SKEW_S=
# merchant addresses
MERCHANT_XPUB=
# confirmations (services/worker)
FINALITY_MODE=               # depth (P0) | finalized (production)
CONFIRMATIONS=               # sim 2, Base Sepolia 5
GRACE_S=                     # 120
DROP_MARGIN_S=               # 60
RECEIPT_POLL_INTERVAL_MS=
# contracts/ (deploy only, never loaded by api/worker)
DEPLOYER_PK=
PAYMASTER_DEPOSIT_WEI=
BUYER_MINT_AMOUNT=           # 100000000 (100 DEMOUSD), minted by setup:buyer to the counterfactual address
BASESCAN_API_KEY=
# sim/ only
SIM_BUNDLER_PK=
SIM_BUYER_OWNER_PK=
MERCHANT_MNEMONIC=
SIM_SPONSOR_DOWN=
# wallet (apps/wallet, VITE_ prefix = public)
VITE_API_URL=
VITE_CHAIN_ID=
VITE_TEST_SIGNER_PK=
```

`VITE_TEST_SIGNER_PK` is a throwaway testnet key that exists only in the browser bundle for the demo. The plan states this explicitly so no one mistakes it for a production pattern.
