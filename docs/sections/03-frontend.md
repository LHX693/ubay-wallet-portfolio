# 03 — Frontend: Ubay Wallet (buyer) and Merchant Checkout

Scope: `apps/wallet` (buyer signing app) and `apps/merchant` (checkout page and merchant dashboard). Both apps are React + Vite + TS, use viem + permissionless.js, and poll API state with TanStack Query. Shared types, zod schemas and state enums come from `packages/shared`. Neither app decides whether an invoice is paid. Both show the state that `services/api` returns.

> Aligned with DEVELOPMENT_PLAN_v0.3. Ports: wallet `http://localhost:5173`, merchant `http://localhost:5174`, API `:8787` (the user's `services/api`, or `packages/mock-api` during UI development; both satisfy the zod contract in `packages/shared`). Chain is config (`VITE_CHAIN_ID`): `31337` local, `84532` Base Sepolia.

Ground rules for both apps:
- **The API is the only source of truth for state.** A userOpHash, a wallet callback or a URL param never moves the UI to "Paid".
- **Amounts are integers in base units.** DEMOUSD has 6 decimals, so `10000000` is shown as `10.00 DEMOUSD`. Format with `formatUnits(amount, 6)` from `packages/shared/format.ts`. Never use floats.
- **Testnet only.** Every screen in both apps shows the "TESTNET – no real value" banner.

## 1. Screens and wireframes

### 1.1 Wallet home (`/`)
```
┌──────────────────────────────────────────┐
│ ⚠ TESTNET – no real value                │
├──────────────────────────────────────────┤
│ [U] Ubay Wallet          ● Base Sepolia  │
│                                          │
│ Smart account                            │
│ 0x7a3F…9c21                    [Copy]    │
│                                          │
│   100.00 DEMOUSD                         │
│   0 ETH   (you don't need ETH for gas)   │
│                                          │
│ Test signer: local key in this browser   │
│ [Show details]  [Reset test signer]      │
│                                          │
│ Recent activity                          │
│  – Paid 10.00 DEMOUSD to Demo Shop  ✓    │
└──────────────────────────────────────────┘
```
- The network badge reads the chain ID from the connected client. If it differs from `VITE_CHAIN_ID` (31337 local, 84532 Base Sepolia), the badge turns red and says "Wrong network". The Pay button stays disabled until the network is correct.
- The address is the counterfactual smart-account address from permissionless.js. Copy writes the full checksummed address to the clipboard and shows a toast: "Address copied".
- Balances come from viem `readContract(balanceOf)` and `getBalance`, polled every 10 s.
- The test signer key comes from `VITE_TEST_SIGNER_PK` when set (sim, e2e and the recorded demo), so `pnpm setup:buyer` can compute the same counterfactual address and mint 100 DEMOUSD to it before the account is deployed. Without it, the wallet generates one with `generatePrivateKey()` and stores it in IndexedDB (falling back to localStorage); the home screen then shows the address to pass to `pnpm setup:buyer --account <addr>`. "Reset test signer" creates a new account with 0 DEMOUSD. The settings sheet labels the key: "This is a throwaway test key stored only in this browser. Never import a real key." The key is never sent to the API.

### 1.2 Payment review (`/pay/:invoiceId#<checkoutToken>`)
```
┌──────────────────────────────────────────┐
│ ⚠ TESTNET – no real value                │
├──────────────────────────────────────────┤
│ Pay Demo Shop                            │
│                                          │
│        10.00 DEMOUSD                     │
│                                          │
│ To        0x51bE…04aA        [▾ expand]  │
│           0x51bE7c…full…address…04aA     │
│ Network   Base Sepolia (84532)           │
│ Token     DEMOUSD  0x1c7D…a3E0           │
│ From      Your smart account 0x7a3F…9c21 │
│ Gas       Sponsored by Ubay – you pay 0  │
│ Expires   in 14:32                       │
│                                          │
│ You are sending 10.00 DEMOUSD to         │
│ Demo Shop. Nothing else is approved.     │
│                                          │
│ [        Sign & Pay        ]             │
│ Cancel                                   │
└──────────────────────────────────────────┘
```
- The countdown is computed from `invoice.expiresAt` and the server-time offset (the API returns `serverNow`). At 0 the screen switches to the Expired state (1.5).
- If the balance is below the invoice amount, Sign & Pay is disabled and the screen says: "Not enough DEMOUSD. You have 4.00, this invoice needs 10.00."

### 1.3 Pending / Confirming
```
┌──────────────────────────────────────────┐
│ ◌ Confirming payment…                    │
│                                          │
│ 10.00 DEMOUSD → Demo Shop                │
│ Operation  0xab12…ef90         [Copy]    │
│ Confirmations  1 / 5   ▓▓░░░░            │
│ [View on BaseScan ↗]                     │
│                                          │
│ Keep this page open or come back later – │
│ we'll pick up where you left off.        │
│ (No button to pay again.)                │
└──────────────────────────────────────────┘
```
- Before inclusion the screen reads "Submitted – waiting to be included" and has no confirmation bar. The explorer link goes to the transaction once `txHash` is known. Until then it links to the UserOp page on JiffyScan or BaseScan.
- `N` (required confirmations) comes from the API. The UI never hard-codes it.

### 1.4 Receipt
```
┌──────────────────────────────────────────┐
│ ✓ Paid                                   │
│ Demo Shop confirmed your payment.        │
│                                          │
│ Amount       10.00 DEMOUSD               │
│ Gas paid by  Ubay (sponsor)  – you: 0 ETH│
│ Signed by    your test signer 0xE4…77b1  │
│ Tx           0x9d4c…11fe   [BaseScan ↗]  │
│ Invoice      inv_01HV…  · 2026-12-05 14:03│
│ New balance  90.00 DEMOUSD               │
│ [Back to wallet]                         │
└──────────────────────────────────────────┘
```
The wallet shows this screen only when the API reports `PAID`.

### 1.5 Error states (wallet)
Every error screen has the same layout: an icon, a heading, a one-line cause, "Your DEMOUSD was not moved and you were not charged gas" (when that is true), and one primary action. See section 6 for the exact text.
```
┌──────────────────────────────────────────┐
│ ✕ Payment not sponsored                  │
│ Ubay can only sponsor this exact         │
│ invoice payment.                         │
│ Nothing was sent. You were not charged.  │
│ Code: SPONSOR_DENIED_CALLDATA            │
│ [Back to merchant]                       │
└──────────────────────────────────────────┘
```

### 1.6 Checkout page (`apps/merchant`, `/checkout/:invoiceId`)
```
┌──────────────────────────────────────────┐
│ ⚠ TESTNET – no real value                │
│ Demo Shop · Order #1042                  │
│ Fictional item: "Golden Badge"           │
│ Total 10.00 DEMOUSD   Expires in 14:32   │
│                                          │
│   ┌─────────┐   Scan with Ubay Wallet    │
│   │ QR CODE │   or                       │
│   └─────────┘   [Open in Ubay Wallet]    │
│                                          │
│ Status: ● Awaiting payment               │
└──────────────────────────────────────────┘
```
The status line changes through: Awaiting payment → Confirming (1/5) → Paid ✓ "Golden Badge unlocked" / Needs review / Expired.

### 1.7 Merchant dashboard (`/dashboard`, `/dashboard/invoices/:id`)
```
Invoices                                     [+ New 10 DEMOUSD invoice]
┌────────┬──────────┬──────────┬────────┬──────────────┬─────────────┐
│Invoice │ Expected │ Verified │ Diff   │ Status       │ Fulfillment │
├────────┼──────────┼──────────┼────────┼──────────────┼─────────────┤
│inv_…1  │ 10.00    │ 10.00    │ 0.00   │ PAID         │ Unlocked    │
│inv_…2  │ 10.00    │ 9.90     │ -0.10  │ NEEDS_REVIEW │ —           │
│inv_…3  │ 10.00    │ —        │ —      │ CONFIRMING   │ —           │
│inv_…4  │ 10.00    │ —        │ —      │ EXPIRED      │ —           │
└────────┴──────────┴──────────┴────────┴──────────────┴─────────────┘

Invoice inv_…2  ·  NEEDS_REVIEW
Exception: UNDERPAID – verified 9.90, expected 10.00 (diff -0.10)
Receiving address 0x51bE…04aA  · Chain 84532 · Token DEMOUSD
Attempts
  #1 INCLUDED_SUCCESS  op 0xab…ef  tx 0x9d…fe [BaseScan ↗] 14:02
Verified transfers
  tx 0x9d…fe log 3  from 0x7a3F…  9.90  conf 5/5  [BaseScan ↗]
Fulfillment: none (manual review required in P0)
```
- On `PAID` the fulfillment column shows "Fictional item unlocked" with the fulfillment record ID and its timestamp.
- Diff = verified − expected, formatted with its sign. Overpayment is green-outlined and underpayment is amber. Both are labelled NEEDS_REVIEW.
- An extra transfer on an already-paid invoice is listed as "Extra payment (flagged)" under Verified transfers. The fulfillment count stays 1.

## 2. How the wallet receives an invoice
1. The checkout (`http://localhost:5174/checkout/:invoiceId`) renders the `checkoutUrl` returned by `POST /invoices`, `http://localhost:5173/pay/<invoiceId>#<checkoutToken>`, as both a QR code and a button. Only the invoice ID (path) and the checkout token (URL fragment, never sent to any server in the request line or Referer) go in the link.
2. The wallet route `/pay/:invoiceId` validates the ID against `InvoiceIdSchema` (zod) and reads the token from `location.hash`. It keeps the token in memory/sessionStorage, sends it as `Authorization: Bearer <checkoutToken>` on buyer routes, and removes the fragment from the address bar with `history.replaceState`. If either is missing or malformed, the wallet shows "This payment link is invalid."
3. The wallet calls `GET /invoices/:id` and parses the response with `InvoiceSchema` from `packages/shared`. The amount, recipient, token, chainId, merchant name and expiry are all taken **only from this response**. Any other URL params (`amount`, `to`, …) are ignored, and a dev-mode console warning is logged.
4. The wallet checks that `invoice.chainId === VITE_CHAIN_ID` (31337 or 84532) and that `invoice.token` equals the configured DEMOUSD address. If either check fails, it shows "This invoice is for a different network or token" and blocks signing.
5. If `invoice.buyerAddress` is not this smart account, the wallet shows "This invoice was issued to a different account" and blocks signing.

## 3. UI state mapping

Each invoice state determines what the wallet and checkout show. The latest attempt state refines this within AWAITING_PAYMENT and CONFIRMING.

| API invoice state (+ latest attempt) | Wallet shows | Wallet primary button | Checkout shows | Dashboard |
|---|---|---|---|---|
| AWAITING_PAYMENT, no attempt | Review screen | **Sign & Pay** enabled (if balance ok, not expired) | "Awaiting payment" + QR | Awaiting payment |
| AWAITING_PAYMENT + CREATED/SIGNED | "Preparing payment…" | disabled (spinner) | "Awaiting payment" | Attempt listed |
| CONFIRMING + SUBMITTED (invoice moves to CONFIRMING in the same transaction, I1) | "Submitted – waiting to be included" | disabled | "Confirming…" | Attempt SUBMITTED |
| CONFIRMING (+ INCLUDED_SUCCESS) | "Confirming payment… x/N" | none | "Confirming (x/N)" – **never "Paid"** | CONFIRMING, verified amount shown |
| PAID | Receipt | "Back to wallet" | "Paid ✓ – Golden Badge unlocked" | PAID, fulfillment "Fictional item unlocked" |
| NEEDS_REVIEW | "Payment received – merchant is reviewing" + verified amount | "Back to merchant" | "Payment under review – no action needed" | Exception reason, diff |
| EXPIRED (no verified transfer) | Expired error | "Back to merchant" | "Expired – create a new order" | EXPIRED |
| AWAITING_PAYMENT + INCLUDED_REVERTED | "Payment failed on-chain. Nothing was sent." | **Try again** enabled | "Awaiting payment" | Attempt REVERTED |
| AWAITING_PAYMENT + DROPPED | "Payment was not included. Nothing was sent." | **Try again** enabled | "Awaiting payment" | Attempt DROPPED |
| AWAITING_PAYMENT + REJECTED_SPONSORSHIP | Error per code (§6) | "Back to merchant" (no retry of a denied payment) | "Awaiting payment" | Attempt + code |
| AWAITING_PAYMENT + CREATED after SPONSOR_UNAVAILABLE | "Sponsor not reachable" | **Try again** (re-requests sponsorship on the same attempt) | "Awaiting payment" | Attempt CREATED |
| any + UNKNOWN | "Checking payment status…" | disabled; no re-sign | Unchanged prior status | Attempt UNKNOWN (worker reconciling) |

The rule is that wording containing "Paid", "Complete" or "Success" appears only when the invoice state is `PAID`. The `StatusLabel` component in each app gets its text from one shared map, `packages/shared/ui-status.ts`. A unit test checks that no state other than PAID maps to a string matching `/paid/i`.

## 4. Double-submit prevention and resume
- **One attempt at a time.** When the buyer taps Sign & Pay, the wallet calls `POST /invoices/:id/attempts`. The API returns the existing unresolved attempt if there is one, or creates a new one. The button is disabled from the first tap until the attempt reaches a terminal state, and a `useRef` lock guards against double clicks within one render.
- **Order of calls after the tap (fixed).** `POST /invoices/:id/attempts` → `POST /sponsor` (ERC-7677 stub, estimate, then final data) → sign locally → `PATCH /attempts/:id {event:"signed", userOp, userOpHash}` → `POST /attempts/:id/submit` (the server relays to the bundler) → poll status. The wallet never calls `eth_sendUserOperation` itself.
- **Resume on reload.** On mount, `/pay` calls the same endpoint (idempotent; it returns the current attempt and does not create one while another is unresolved). It then routes to the screen for that attempt's state:
  - SIGNED but not SUBMITTED, with a userOp stored on the server: call `POST /attempts/:id/submit` so the server relays **the same signed userOp** (same hash). Never sign again.
  - SUBMITTED or UNKNOWN: poll only (`GET /invoices/:id/status` every 3 s with `ETag`, backing off to 10 s).
  - CREATED with no signature: show the review screen again. The buyer has to tap Sign & Pay deliberately.
- **No automatic re-sign.** The wallet never calls `signUserOperation` without a fresh user tap on a review screen that shows the current amount.
- **Submit timeout.** If the bundler call times out, the attempt stays SUBMITTED/UNKNOWN and the wallet shows "Checking payment status…". The worker reconciles. The buyer cannot sign again until the API reports a terminal state.
- **When "Try again" is allowed.** The invoice is still AWAITING_PAYMENT and not expired, **and** either the latest attempt is INCLUDED_REVERTED or DROPPED (Try again calls `POST /invoices/:id/attempts`, which creates attempt #n+1, and returns to the review screen), or the last sponsorship call returned SPONSOR_UNAVAILABLE (the attempt is still CREATED; Try again repeats the same sponsored path on it).

## 5. Signing UX and Ubay branding

**Before signing, the buyer sees:** the decoded intent, not hex. The wallet builds the call itself from the invoice (`DEMOUSD.transfer(invoice.receivingAddress, invoice.amount)`), then decodes its own calldata with `decodeFunctionData` and checks that the decoded result matches the invoice before rendering it. If they don't match, signing is blocked.

```ts
const data = encodeFunctionData({ abi: erc20Abi, functionName: 'transfer',
  args: [invoice.receivingAddress, BigInt(invoice.amount)] });
const d = decodeFunctionData({ abi: erc20Abi, data });
assert(d.args[0] === invoice.receivingAddress && d.args[1] === BigInt(invoice.amount));
```

Text shown above the button:
> **You are sending 10.00 DEMOUSD to Demo Shop** (0x51bE…04aA) on Base Sepolia.
> This is one token transfer and nothing else. No approvals, no other contracts.
> Gas is sponsored by Ubay. You pay 0 ETH.
> Signing uses the test key stored in this browser.

A "Technical details" disclosure (collapsed by default) shows the EntryPoint address, smart-account nonce, the paymaster ("Ubay test paymaster") and the raw calldata for curious reviewers.

**Branding (light):**
- Name: "Ubay" for the company and sponsor ("Gas sponsored by Ubay"). "Ubay Wallet" for the app. Never "UBAY" or "UBay".
- Tone: plain, calm, specific. State what happened and whether money moved. No exclamation marks, no crypto jargon in primary text. Hashes go in secondary text.
- Tokens (CSS variables in `packages/shared/theme.css`):
  `--ubay-primary: #2F5BEA; --ubay-ink: #14161A; --ubay-surface: #FFFFFF; --ubay-muted: #6B7280; --ubay-success: #1F9D55; --ubay-warning: #B7791F; --ubay-danger: #C53030; --ubay-testnet: #FDE68A;` with dark-mode overrides under `prefers-color-scheme: dark`.
- Logo placeholder: a rounded square with the letter "U" (`<UbayMark/>`, SVG, 24/40 px). The merchant app uses a neutral "Demo Shop" wordmark so the two parties are visually distinct.

## 6. Accessibility, responsiveness and error text
- Mobile first: single column with a max width of 480 px for the wallet, 16 px gutters, and touch targets of at least 44 px. The dashboard table turns into cards below 640 px.
- Status changes are announced through an `aria-live="polite"` region. Errors use `role="alert"`. The countdown is not announced every second; it is announced only at 5:00, 1:00 and on expiry.
- Colour is never the only signal: every status has an icon and text. Contrast is at least 4.5:1. Visible focus rings. Full keyboard flow on review → sign.
- Addresses are shortened visually but carry the full value in `aria-label` and `title`. Copy buttons have labels such as "Copy smart account address".
- Respect `prefers-reduced-motion` (no spinner animation; show a static "…" instead).

| Code / case | Heading | Body | Action |
|---|---|---|---|
| SPONSOR_DENIED_CALLDATA | Payment not sponsored | Ubay only sponsors the exact invoice transfer. This request didn't match, so nothing was sent and you were not charged. | Back to merchant |
| SPONSOR_CAP_EXCEEDED | Payment not sponsored | This payment needs more gas than Ubay sponsors for a single payment. Nothing was sent and you were not charged. | Back to merchant |
| SPONSOR_BUDGET_EXHAUSTED | Sponsorship paused | Ubay's demo gas budget has run out. Nothing was sent and you were not charged. Please try again later. | Back to merchant |
| SPONSOR_UNAVAILABLE | Sponsor not reachable | We couldn't reach Ubay's gas sponsor. Nothing was sent and you were not charged. | Try again |
| Expired | This invoice has expired | The payment window closed at 14:17. Nothing was sent. Ask the merchant for a new invoice. | Back to merchant |
| INCLUDED_REVERTED | Payment failed | The network rejected the transfer. Your DEMOUSD was not moved. | Try again |
| DROPPED | Payment not included | The payment wasn't picked up by the network. Your DEMOUSD was not moved. | Try again |

In every sponsorship error case the wallet does **not** fall back to a self-paid userOp. The wallet has no code path that builds one.

## 7. Folder structure
```
apps/wallet/src/
  main.tsx, App.tsx, router.tsx          # routes: /, /pay/:invoiceId, /settings
  config/chain.ts                        # chain (31337 | 84532), DEMOUSD addr, explorer URLs
  signer/testSigner.ts                   # generate/load key (IndexedDB), never exported
  account/smartAccount.ts                # permissionless.js account + bundler/paymaster clients
  api/client.ts, api/queries.ts          # fetch + zod parse; TanStack Query hooks
  features/home/        HomeScreen, BalanceCard, AddressChip
  features/pay/         PayRoute, ReviewScreen, DecodedCall, ExpiryCountdown,
                        PendingScreen, ReceiptScreen, ErrorScreen, usePaymentFlow.ts
  components/           TestnetBanner, NetworkBadge, StatusLabel, CopyButton, UbayMark
  styles/               imports packages/shared/theme.css

apps/merchant/src/
  router.tsx                             # /checkout/:id, /dashboard, /dashboard/invoices/:id  (port 5174)
  api/client.ts, api/queries.ts
  features/checkout/    CheckoutPage, PayQr, StatusPanel
  features/dashboard/   InvoiceTable, InvoiceDetail, AttemptsList, TransfersList,
                        ExceptionBanner, FulfillmentBadge, CreateInvoiceButton
  components/           TestnetBanner, StatusLabel, ExplorerLink, Amount

packages/shared/        types.ts, schemas.ts (zod), states.ts, ui-status.ts, format.ts, theme.css
```
`usePaymentFlow` is a small reducer (`idle → creatingAttempt → signing → submitting → polling → terminal`) driven by the API attempt state. It is unit tested against fixtures from `sim/`.

## 8. 90-second walkthrough script (handoff video)
| Time | Screen | Narration |
|---|---|---|
| 0:00–0:08 | Split view: checkout left, wallet right | "Ubay Wallet on Base Sepolia testnet. DEMOUSD is a fictional token with no value." |
| 0:08–0:18 | Merchant dashboard → New invoice → Checkout | "Demo Shop creates a 10 DEMOUSD invoice with its own receiving address and a 15-minute expiry." |
| 0:18–0:28 | Wallet home | "The buyer's smart account holds 100 DEMOUSD and **zero ETH**, so it can't pay gas itself." |
| 0:28–0:40 | Scan QR → Review | "The wallet fetches the invoice from the API by ID; it doesn't trust the link for the amount or recipient. It shows one transfer: 10 DEMOUSD to Demo Shop, gas sponsored by Ubay." |
| 0:40–0:48 | Tap Sign & Pay; open Technical details | "**The buyer signs** in the browser with a local test key. The key never leaves the browser." |
| 0:48–0:58 | Pending screen + checkout "Confirming 1/5" | "We have an operation hash, but the checkout says Confirming, not Paid. A hash isn't proof of payment." |
| 0:58–1:08 | BaseScan tx page | "On-chain: the bundler sent the transaction and **Ubay's paymaster paid the gas**. The buyer's ETH is still zero." |
| 1:08–1:20 | Dashboard invoice detail | "**Why the merchant released the order:** the worker checked the UserOperation succeeded, matched chain, token, sender, recipient and amount 10.00 = 10.00, waited 5 confirmations, then marked it Paid and wrote exactly one fulfillment." |
| 1:20–1:30 | Checkout "Golden Badge unlocked"; wallet 90 DEMOUSD | "The fictional item is unlocked and the buyer has 90 DEMOUSD. A blocked-sponsorship example and the full acceptance results are in the test report." |
