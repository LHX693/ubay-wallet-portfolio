# Ubay Wallet — Product Design Spec (P0, testnet)

Owner: product design · Status: v1 for P0 build · Applies to `apps/wallet` (:5173) and `apps/merchant` (:5174)
Implementation kit: [`packages/brand`](../../packages/brand/README.md) (`@ubay/brand/tokens.css`, `base.css`, `logo`, `copy`)
Review against: [`DESIGN_QA_CHECKLIST.md`](./DESIGN_QA_CHECKLIST.md)
Source docs: [`PLAN_v0.2_original.md`](../PLAN_v0.2_original.md), [`sections/03-frontend.md`](../sections/03-frontend.md). Where this spec and 03-frontend disagree on copy, this spec wins; where they disagree on behaviour, 03-frontend wins.

---

## 1. Product principles

1. **Trust comes from the server, not the screen.** The UI only shows what the API reports. A userOpHash, a wallet callback, a URL param or a timer never moves anything to "Paid".
2. **Never say Paid early.** "Paid", "Complete", "Success", "Done", "Confirmed" (as a final word) and a green check appear **only** when the invoice state is `PAID`. Before that, say "Submitted", "Confirming x/N", "Checking payment status".
3. **Be explicit about who pays gas.** The buyer pays **0 ETH**. Ubay sponsors gas. Every screen that mentions gas says "Gas sponsored by Ubay – you pay 0 ETH". Never imply the buyer paid, might pay, or could be charged gas. There is no self-paid fallback, so the UI never offers one.
4. **Always say whether money moved.** Every error tells the buyer whether DEMOUSD was sent and whether they were charged. If the answer is unknown, say "Checking payment status…", not "failed".
5. **One payment at a time.** The UI makes a second signature impossible while an attempt is unresolved, and it says so ("Please don't pay again").
6. **Testnet honesty.** Every screen in both apps shows `TESTNET – no real value`. DEMOUSD is "a fictional token with no value". Fulfillment is "Fictional item unlocked". No real-money language ("deposit", "cash out", "funds are safe").
7. **Plain first, technical second.** Primary text is human ("You are sending 10.00 DEMOUSD to Demo Shop"). Hashes, nonces, EntryPoint and calldata live in secondary text or a collapsed "Technical details".
8. **Two parties, two brands.** Ubay (wallet, sponsor) and Demo Shop (merchant) look different. The checkout never looks like a Ubay screen; the wallet never looks like the shop.

## 2. Personas

| Persona | Context | Needs | Fears / failure we design against | Design response |
|---|---|---|---|---|
| **Mina – buyer** (crypto-novice, zero ETH) | Scans a QR on her phone, 360–414 px wide; has 100 DEMOUSD, 0 ETH | Know exactly what she is paying, to whom, and that she needs no ETH | "Will this drain my wallet?", "Did it go through? Should I tap again?", "Why does it say gas?" | Decoded single-transfer summary, "you pay 0 ETH", single big amount, disabled button + resume after reload, plain error copy saying nothing moved |
| **Theo – merchant operator** | Desktop dashboard at :5174, creates invoices and releases orders | See expected vs verified amount, know when it is safe to fulfill, and why an invoice is in review | Releasing goods on an op hash; double fulfillment; missing an underpayment | Status never Paid before worker confirms; Expected / Verified / Diff columns; exception banner with reason; fulfillment count visible |
| **Riya – demo viewer / recruiter** | Watches the 90-s video or clicks through split-screen | Understand in seconds: who signed, who paid gas, why the merchant released the order | Jargon, unclear trust story, "is this real money?" | Testnet banner, "Gas paid by Ubay (sponsor) – you: 0 ETH" on receipt, dashboard "Why released" checklist, explorer links |

## 3. User flows

### 3.1 Buyer pay flow (with resume and every error branch)

```mermaid
flowchart TD
  A(["Open /pay/:invoiceId#token"]) --> B{"ID + token valid?"}
  B -- no --> E_LINK[/Error: This payment link is invalid/]
  B -- yes --> C[Strip fragment · GET /invoices/:id]
  C -- 404 --> E_NF[/Error: Invoice not found/]
  C -- 401 --> E_LINK
  C -- network --> E_NET[/Error: Can't reach Ubay · Try again/]
  C -- ok --> D{"chainId + token match config?"}
  D -- no --> E_CHAIN[/Error WRONG_CHAIN: Wrong network/]
  D -- yes --> F{buyerAddress = this account?}
  F -- no --> E_SENDER[/Error SENDER_MISMATCH: Different account/]
  F -- yes --> R{Resume: POST /invoices/:id/attempts<br/>returns current attempt}

  R -- invoice PAID --> RCPT[[Receipt ✓ Paid]]
  R -- invoice NEEDS_REVIEW --> REV[[Payment received – merchant is reviewing]]
  R -- invoice EXPIRED --> E_EXP[/Error INVOICE_EXPIRED/]
  R -- "attempt SIGNED, not submitted" --> RESUB[POST /attempts/:id/submit<br/>same signed userOp, no re-sign] --> POLL
  R -- "attempt SUBMITTED / UNKNOWN / INCLUDED_SUCCESS" --> POLL
  R -- "no attempt / CREATED unsigned" --> REVIEW

  REVIEW[Review screen] --> BAL{"Balance ≥ amount<br/>and not expired?"}
  BAL -- "no, balance" --> REVIEW_LOW["Review: Not enough DEMOUSD · button disabled"]
  BAL -- "no, countdown 0" --> E_EXP
  BAL -- yes --> TAP(["Tap Sign & Pay · lock button"])
  TAP --> SP[POST /sponsor]
  SP -- "SPONSOR_DENIED_*, CAP_EXCEEDED, BUDGET_EXHAUSTED, INVOICE_INACTIVE" --> E_SP[/"Error per code · Back to merchant<br/>Nothing was sent, not charged"/]
  SP -- SPONSOR_UNAVAILABLE --> E_UNAV[/Sponsor not reachable · Try again/] -- Try again --> REVIEW
  SP -- SPONSOR_ATTEMPT_IN_FLIGHT --> POLL
  SP -- ok --> SIGN[Sign locally with test key] --> PATCH[PATCH attempt signed] --> SUB[POST submit]
  SUB -- timeout --> CHECK[Checking payment status… · no re-sign] --> POLL
  SUB -- ok --> POLL[Pending: Submitted – waiting to be included]
  POLL --> P2{GET /invoices/:id/status}
  P2 -- CONFIRMING x/N --> CONF[Confirming payment… x/N] --> P2
  P2 -- PAID --> RCPT
  P2 -- NEEDS_REVIEW --> REV
  P2 -- "AWAITING + INCLUDED_REVERTED" --> E_REV[/Payment failed · Try again/] -- Try again --> REVIEW
  P2 -- "AWAITING + DROPPED" --> E_DROP[/Payment not included · Try again/] -- Try again --> REVIEW
  P2 -- EXPIRED --> E_EXP
  P2 -- UNKNOWN --> CHECK
```

Notes: "Try again" always returns to the **Review** screen; the buyer must tap Sign & Pay again. Reload at any node re-enters at `R`.

### 3.2 Merchant: create → verify → fulfill

```mermaid
flowchart LR
  A([Dashboard]) --> B[+ New 10 DEMOUSD invoice] --> C[POST /invoices]
  C -- error --> CE[/Inline alert: Couldn't create invoice · Retry/]
  C -- ok --> D[Checkout /checkout/:id<br/>QR + Open in Ubay Wallet · Awaiting payment]
  D --> E{Status poll}
  E -- CONFIRMING --> F[Confirming x/N<br/>Fulfillment: —]
  F --> E
  E -- PAID --> G[✓ Paid · Golden Badge unlocked<br/>Dashboard: Fictional item unlocked · fulfillment id + time]
  E -- NEEDS_REVIEW --> H[Payment under review – no action needed<br/>Dashboard: exception banner]
  E -- EXPIRED --> I[Expired – create a new order]
  G --> J[Invoice detail: Why released checklist<br/>attempts · verified transfers · explorer links]
```

### 3.3 Needs-review handling (merchant)

```mermaid
flowchart TD
  A[Invoice NEEDS_REVIEW] --> B{reviewReason}
  B -- UNDERPAID --> U[Amber diff, e.g. −0.10<br/>Exception: Underpaid]
  B -- OVERPAID --> O[Green-outlined diff, e.g. +0.10<br/>Exception: Overpaid]
  B -- LATE --> L[Exception: Received after expiry]
  U & O & L --> M["Show verified transfers + explorer links"]
  M --> N["Fulfillment: none – manual review required in P0"]
  N --> P["Operator resolves outside the app<br/>no top-up, refund or unlock buttons in P0"]
  X[Extra transfer on PAID invoice] --> Y["Listed under Verified transfers as<br/>Extra payment - flagged"] --> Z[Invoice stays PAID · fulfillment count stays 1]
```

## 4. Global layout & components

| Element | Spec | Classes / tokens |
|---|---|---|
| Testnet banner | First element in `<body>`, sticky, not dismissible, on **every** route incl. errors and 404. Text: `⚠ TESTNET – no real value`. Optional suffix on wide screens: ` · DEMOUSD is a fictional token`. `role="note"` (not `alert`). | `.ubay-banner--testnet` |
| App header (wallet) | Ubay mark 24 px + "Ubay Wallet" · network badge right | `ubayLockupSvg` or mark + text, `color: var(--ubay-color-primary)` |
| App header (merchant) | Text wordmark "Demo Shop" in `--ubay-color-text`, no Ubay mark. Footer may say "Payments by Ubay Wallet (testnet)". | — |
| Network badge | `● Base Sepolia` / `● Local (31337)`; wrong chain: `✕ Wrong network` | `.ubay-badge--awaiting` / `.ubay-badge--review` |
| Page column | Wallet: max 480 px, 16 px gutters. Merchant checkout: max 480 px. Dashboard: max 72 rem; table → cards < 640 px | `.ubay-container`, `.ubay-container--wide` |
| Amount | `10.00 DEMOUSD` — 2 decimals for display (from base units, never floats); unit smaller + muted | `.ubay-amount` + `.ubay-amount__unit`; hero `--hero` |
| Address/hash | `0x51bE…04aA` (6+4); full value in `title` and `aria-label`; copy button next to it | `.ubay-address`, `--chip`, `--full` when expanded |
| Primary action | One per screen, full width on mobile | `.ubay-button.ubay-button--block` |
| Error screen | Icon · heading · one-line cause · money-moved line · `Code: XYZ` in meta · one primary action | `.ubay-card` + `role="alert"` on heading container |

## 5. Screen specs — Wallet (`apps/wallet`)

### W1. Home `/`
**Purpose:** show the account is ready to pay with zero ETH.
**Hierarchy:** banner → header (mark, "Ubay Wallet", network badge) → Smart account card → Balance card → Test signer card → Recent activity.

| Block | Copy | Tokens/classes |
|---|---|---|
| Account | Label `Smart account`; value `0x7a3F…9c21`; button `Copy` (aria-label `Copy smart account address`) | `.ubay-card`, `.ubay-address--chip`, `.ubay-button--ghost.ubay-button--sm` |
| Balance | `100.00 DEMOUSD` (hero); below: `0 ETH · You don't need ETH – Ubay sponsors gas for invoice payments.` | `.ubay-amount--hero`, `.ubay-meta` |
| Signer | `Test signer: local key in this browser` · `[Show details]` `[Reset test signer]`. Details sheet: `This is a throwaway test key stored only in this browser. Never import a real key.` | `.ubay-button--secondary.ubay-button--sm`; Reset uses `--danger` inside the confirm dialog |
| Reset confirm | Title `Reset test signer?` Body `This creates a new account with 0 DEMOUSD. The old test account stays on-chain but this browser won't be able to use it.` Actions `Reset` (danger) / `Cancel` | `.ubay-button--danger`, `.ubay-button--secondary` |
| Unfunded hint | When balance is 0 and no `VITE_TEST_SIGNER_PK`: `This account has no DEMOUSD yet. Run pnpm --filter @ubay/sim seed-buyer --account 0x7a3F…9c21 to mint test tokens.` | `.ubay-alert` (info) |
| Activity | `Paid 10.00 DEMOUSD to Demo Shop` + `.ubay-badge--paid` only if API state PAID; otherwise use the status label (`Confirming 2/5 · 10.00 DEMOUSD to Demo Shop`) | `.ubay-badge--*` |

States: **Loading** – skeleton lines for address and balance (`.ubay-skeleton`), no "0.00" placeholder. **Empty activity** – `No payments yet. Scan a checkout QR code to pay.` **Error (RPC)** – `Couldn't load your balance. Retrying…` (meta text, no modal). **Wrong network** – badge `✕ Wrong network` and alert `Ubay Wallet is set up for Base Sepolia (84532). Switch the app configuration to continue.`

### W2. Payment review `/pay/:invoiceId`
**Purpose:** buyer understands and approves exactly one transfer.
**Hierarchy:** `Pay Demo Shop` (h1) → hero amount → details `<dl>` → plain-language summary → primary button → Cancel → Technical details (collapsed).

| Row (`.ubay-kv`) | Value |
|---|---|
| To | `Demo Shop` + `0x51bE…04aA` with `[Show full address]` toggle (expands to `.ubay-address--full`) |
| Network | `Base Sepolia (84532)` |
| Token | `DEMOUSD` `0x1c7D…a3E0` |
| From | `Your smart account 0x7a3F…9c21` |
| Gas | `Sponsored by Ubay – you pay 0 ETH` (plain `--ubay-color-text`; no ✓ and no green – green and ✓ are reserved for `PAID`) |
| Expires | `in 14:32` (see §8.3) |

Summary (above button, `.ubay-alert` info):
> **You are sending 10.00 DEMOUSD to Demo Shop** (0x51bE…04aA) on Base Sepolia.
> This is one token transfer and nothing else. No approvals, no other contracts.
> Gas is sponsored by Ubay. You pay 0 ETH.
> Signing uses the test key stored in this browser.

Primary: `Sign & Pay` (`.ubay-button--block`). Secondary: `Cancel` (`.ubay-button--ghost`) → back to checkout/merchant.
Technical details (`<details>`): `EntryPoint`, `Account nonce`, `Paymaster: Ubay test paymaster`, `Call: DEMOUSD.transfer(0x51bE…04aA, 10000000)`, raw calldata in `.ubay-address--full`.

States:
- **Loading:** `Loading invoice…` + skeleton for amount; button hidden (not disabled-with-label).
- **Insufficient balance:** button disabled; `.ubay-field__error`-style line: `Not enough DEMOUSD. You have 4.00, this invoice needs 10.00.`
- **Calldata self-check mismatch:** block screen: heading `Can't verify this payment`, body `The payment we built doesn't match the invoice, so signing is blocked. Nothing was sent.` Action `Back to merchant`.
- **Busy after tap:** button `aria-busy="true"` + disabled; label progresses `Preparing payment…` → `Waiting for signature…` → `Sending…`. Cancel hidden after signing starts.
- **Preparing (attempt CREATED/SIGNED on resume):** `Preparing payment…`, spinner, button disabled.

### W3. Pending / Confirming
**Purpose:** reassure, show progress, prevent double pay.

| Sub-state | Heading (in `aria-live="polite"`) | Body |
|---|---|---|
| SUBMITTED, not included | `Submitted – waiting to be included` | No progress bar. `10.00 DEMOUSD → Demo Shop` |
| CONFIRMING + INCLUDED_SUCCESS | `Confirming payment… 2/5` | `.ubay-progress` value=2 max=5 |
| UNKNOWN / submit timeout | `Checking payment status…` | `This can take a minute. Please don't pay again.` |

Always present: `Operation 0xab12…ef90 [Copy]`; `View on BaseScan ↗` (tx once `txHash` known, else UserOp page); footer `Keep this page open or come back later – we'll pick up where you left off.` **No pay button.** Badge: `.ubay-badge--confirming`. Never green, never ✓.

### W4. Receipt (only when invoice `PAID`)
Heading `✓ Paid` (`.ubay-badge--paid` + h1). Sub: `Demo Shop confirmed your payment.`

| Row | Value |
|---|---|
| Amount | `10.00 DEMOUSD` |
| Gas paid by | `Ubay (sponsor) – you paid 0 ETH` |
| Signed by | `Your test signer 0xE4…77b1` |
| Transaction | `0x9d4c…11fe` `[BaseScan ↗]` |
| Invoice | `inv_01HV…` · `5 Dec 2026, 14:03` |
| New balance | `90.00 DEMOUSD` |

Primary `Back to wallet`. Secondary ghost `Back to Demo Shop`.

### W5. Under review (invoice `NEEDS_REVIEW`)
Badge `.ubay-badge--review` `Needs review`. Heading `Payment received – merchant is reviewing`. Body: `Demo Shop received 9.90 DEMOUSD for a 10.00 DEMOUSD invoice. They'll sort it out; you don't need to do anything or pay again.` (LATE: `Your payment arrived after the invoice expired. Demo Shop will review it; you don't need to pay again.`) Action `Back to merchant`. Never "Paid".

### W6. Error screens
Layout: icon `✕` (or `!` for paused) · h1 heading · body · `.ubay-meta` `Code: <CODE>` · one primary button. Container `role="alert"`.

**Sponsorship deny codes** (no self-paid fallback exists — never offer "pay gas yourself"):

| Code | Heading | Body | Action |
|---|---|---|---|
| `SPONSOR_DENIED_CALLDATA` | Payment not sponsored | Ubay only sponsors the exact invoice transfer. This request didn't match, so it was stopped. Nothing was sent and you were not charged. | Back to merchant |
| `SPONSOR_CAP_EXCEEDED` | Payment not sponsored | This payment needs more gas than Ubay sponsors for a single payment. Nothing was sent and you were not charged. | Back to merchant |
| `SPONSOR_BUDGET_EXHAUSTED` | Sponsorship paused | Ubay's demo gas budget has run out for now. Nothing was sent and you were not charged. Please try again later. | Back to merchant |
| `SPONSOR_UNAVAILABLE` | Sponsor not reachable | We couldn't reach Ubay's gas sponsor. Nothing was sent and you were not charged. You can try again – you'll review the payment before signing. | Try again |
| `SPONSOR_DENIED_SENDER` | Payment not sponsored | Ubay only sponsors payments from the account this invoice was issued to. Nothing was sent and you were not charged. | Back to merchant |
| `SPONSOR_DENIED_VALUE` / `_TOKEN` / `_RECIPIENT` / `_AMOUNT` / `_INITCODE` | Payment not sponsored | (see `@ubay/shared` `SPONSOR_ERROR_COPY`) … Nothing was sent and you were not charged. | Back to merchant |
| `SPONSOR_INVOICE_INACTIVE` | This invoice is no longer open | It has expired or already has a payment. Nothing was sent and you were not charged. | Back to merchant |
| `SPONSOR_ATTEMPT_IN_FLIGHT` | (no error screen) | Route to W3 `Checking payment status…` | — |

**API / client errors:**

| Code | Heading | Body | Action |
|---|---|---|---|
| `INVOICE_EXPIRED` (or countdown hit 0) | This invoice has expired | The payment window closed at 14:17. Nothing was sent. Ask the merchant for a new invoice. | Back to merchant |
| `WRONG_CHAIN` (API or client chain/token check) | Wrong network | This invoice is for a different network or token. Signing is blocked, so nothing was sent. | Back to merchant |
| `SENDER_MISMATCH` | Different account | This invoice was issued to a different account. Signing is blocked, so nothing was sent. | Back to merchant |
| `UNAUTHORIZED` / bad link | This payment link is invalid | The link is missing its access code or has been changed. Open the link from the checkout page again. | Back to merchant |
| `INVOICE_NOT_FOUND` | Invoice not found | We couldn't find this invoice. Check the link or ask the merchant for a new one. | Back to merchant |
| `NETWORK_ERROR` (before signing) | Can't reach Ubay | Check your connection. Nothing was sent. | Try again |
| `NETWORK_ERROR` (after signing) | (no error screen) | Route to W3 `Checking payment status…` — money state unknown, never claim "nothing was sent". | — |
| Attempt `INCLUDED_REVERTED` | Payment failed | The network rejected the transfer. Your DEMOUSD was not moved and you were not charged gas. | Try again |
| Attempt `DROPPED` | Payment not included | The payment wasn't picked up by the network. Your DEMOUSD was not moved and you were not charged gas. | Try again |

Rule: "Nothing was sent / not charged" may be shown **only** when it is known true (pre-sign errors, sponsorship denials, REVERTED, DROPPED). For UNKNOWN or post-sign network errors show `Checking payment status…`.

## 6. Screen specs — Merchant (`apps/merchant`)

### M1. Checkout `/checkout/:invoiceId`
**Purpose:** let the buyer start payment and watch status; Demo Shop branding.
**Hierarchy:** banner → `Demo Shop · Order #1042` → item `Fictional item: "Golden Badge"` → total `10.00 DEMOUSD` + `Expires in 14:32` → QR card (`Scan with Ubay Wallet` / `or` / `[Open in Ubay Wallet]`) → status panel (`aria-live="polite"`).

| Invoice state | Status panel | Badge | QR / button |
|---|---|---|---|
| AWAITING_PAYMENT | `Awaiting payment` | `--awaiting` | shown |
| CONFIRMING | `Confirming 2/5` + `.ubay-progress`; sub `Payment detected. Waiting for confirmations before unlocking.` | `--confirming` | hidden |
| PAID | `✓` icon + `Paid – Golden Badge unlocked` + unlock code | `--paid` | hidden |
| NEEDS_REVIEW | `Payment under review – no action needed` | `--review` | hidden |
| EXPIRED | `Expired – create a new order` + `[Start a new order]` | `--expired` | hidden |

QR: alt text `QR code to pay invoice inv_01HV… in Ubay Wallet`; quiet zone ≥ 4 modules; on dark theme render QR on a white `.ubay-card` so scanners work. Button opens the `checkoutUrl` (new tab). Loading: skeleton QR square. Error: `We couldn't load this order. [Retry]`.

### M2. Dashboard `/dashboard`
Header `Invoices` + primary `+ New 10 DEMOUSD invoice` (busy: `Creating…`).
Table (`.ubay-table`, numeric columns `.ubay-num`): `Invoice | Created | Expected | Verified | Diff | Status | Fulfillment`.
- Verified/Diff show `—` until a verified transfer exists. Diff = verified − expected, signed: `+0.10`, `−0.10` (U+2212), `0.00`.
- Diff styling: underpaid → `--ubay-color-warning` text + `−`; overpaid → green outline chip (`border: 1px solid var(--ubay-color-success-border)`), both with status `Needs review`.
- Status uses `INVOICE_STATUS_COPY` labels; CONFIRMING shows `Confirming 3/5`.
- Fulfillment: `Fictional item unlocked` (PAID) or `—`.
- < 640 px: each row becomes a `.ubay-card` with the same fields as `.ubay-kv`.
States: **Loading** 3 skeleton rows. **Empty** `No invoices yet. Create a 10 DEMOUSD test invoice to start the demo.` + primary button. **Error** `.ubay-alert--danger` `Couldn't load invoices. [Retry]`.

### M3. Invoice detail `/dashboard/invoices/:id`
Hierarchy: title `Invoice inv_…2` + badge → exception banner (if any) → Summary `<dl>` → **Why released** (PAID only) → Attempts → Verified transfers → Fulfillment.

- **Exception banner** (`.ubay-alert--warning`, NEEDS_REVIEW): `Exception: Underpaid – verified 9.90, expected 10.00 (diff −0.10)`; `Overpaid – verified 10.10, expected 10.00 (diff +0.10)`; `Received after expiry – verified 10.00 at 14:21, invoice expired 14:17`. Footer: `Fulfillment: none – manual review required in P0.`
- **Summary:** Receiving address, Chain, Token, Buyer account, Expected, Verified, Diff, Expires/Expired.
- **Why released** (PAID, `.ubay-alert--success`), checklist with ✓ text icons: `UserOperation succeeded` · `Chain 84532 matched` · `Token DEMOUSD matched` · `Sender 0x7a3F…9c21 matched` · `Recipient 0x51bE…04aA matched` · `Amount 10.00 = 10.00` · `5/5 confirmations` · `One fulfillment recorded (ful_…, 14:03)`.
- **Attempts:** `#1 · <ATTEMPT_STATUS badge> · op 0xab…ef · tx 0x9d…fe [BaseScan ↗] · 14:02`; denied attempts show `Code: SPONSOR_CAP_EXCEEDED`.
- **Verified transfers:** `tx 0x9d…fe · log 3 · from 0x7a3F… · 9.90 · 5/5 [BaseScan ↗]`; extra on PAID: badge `.ubay-badge--review` `Extra payment (flagged)`.
- **Fulfillment:** `Fictional item unlocked · ful_… · 14:03` or `None`.

## 7. Status badge mapping

Invoice (`INVOICE_STATUS_COPY` in `@ubay/shared`, `packages/shared/src/ui-status.ts`):

| Invoice state | Label | Class | Icon | Wallet | Checkout |
|---|---|---|---|---|---|
| AWAITING_PAYMENT | Awaiting payment | `.ubay-badge--awaiting` | ● | Review | Awaiting payment |
| CONFIRMING | Confirming x/N | `.ubay-badge--confirming` (pulsing dot) | ◌ | Confirming payment… x/N | Confirming x/N |
| PAID | Paid | `.ubay-badge--paid` | ✓ | Receipt | ✓ Paid – Golden Badge unlocked |
| NEEDS_REVIEW | Needs review | `.ubay-badge--review` | ! | Payment received – merchant is reviewing | Payment under review – no action needed |
| EXPIRED | Expired | `.ubay-badge--expired` | – | This invoice has expired | Expired – create a new order |

Attempt (`ATTEMPT_AUDIT_COPY` in `@ubay/shared`, dashboard + wallet sub-state only — never used as the headline status):

| Attempt state | Label | Class | Wallet headline |
|---|---|---|---|
| CREATED | Created | `--neutral` | Review (or Preparing payment…) |
| SIGNED | Signed | `--awaiting` | Preparing payment… |
| SUBMITTED | Submitted | `--confirming` | Submitted – waiting to be included |
| INCLUDED_SUCCESS | Included – operation succeeded | `--confirming` | Confirming payment… x/N |
| INCLUDED_REVERTED | Included – operation reverted | `--failed` | Payment failed |
| DROPPED | Dropped | `--failed` | Payment not included |
| REJECTED_SPONSORSHIP | Sponsorship denied | `--failed` | Error per code |
| UNKNOWN | Checking status | `--confirming` | Checking payment status… |

Testable rule: for every state except invoice `PAID`, label must not match `/paid|complete|success/i`. ("Included – operation succeeded" does not match `/success/i`; keep it that way.)

## 8. Microinteractions

### 8.1 Confirming progress (x/N)
- `x = confirmations.current`, `N = confirmations.required` from the API; never hard-code 5. Clamp `x ≤ N`.
- Render `<progress class="ubay-progress" max={N} value={x} aria-label="Confirmations">` plus visible text `2/5`.
- Before inclusion (`current = 0`, SUBMITTED) hide the bar; show `Submitted – waiting to be included`.
- Reaching N/N does **not** switch to Paid. Keep `Confirming 5/5` until the API reports `PAID` (worker writes fulfillment).
- Bar width animates with `--ubay-duration-slow`; none under reduced motion.

### 8.2 Copy to clipboard
- Button label `Copy`, aria-label `Copy <what>` (e.g. `Copy smart account address`, `Copy operation hash`).
- On success: set `data-copied="true"` for 1500 ms, label → `Copied`, icon ✓, announce `Address copied` via the polite live region (a toast is optional, not required). Copies the **full checksummed** value.
- On failure: label `Couldn't copy`; select the full value text so the user can copy manually.

### 8.3 Countdown
- `remaining = expiresAt − (Date.now()/1000 + serverOffset)` where `serverOffset = serverNow − clientNow` at fetch time.
- Format `in 14:32` (mm:ss); ≥ 1 h → `in 1 h 02 min`. Below 2:00 → text `--ubay-color-warning` with `!` icon. At 0 → switch to Expired error **and** disable Sign & Pay in the same tick.
- Tick every 1 s visually; screen readers: not announced per second. Announce via polite region only at `5 minutes left`, `1 minute left`, and `This invoice has expired`.
- Pause ticking when the tab is hidden; recompute on `visibilitychange`.
- Checkout uses the same formatter.

### 8.4 aria-live rules
- One persistent `<div aria-live="polite" aria-atomic="true" class="ubay-visually-hidden">` per app, mounted at root (so it exists before updates).
- Announce: state transitions (`Payment submitted`, `Confirming, 2 of 5`, `Paid. Demo Shop confirmed your payment.`), copy results, countdown milestones.
- Confirmation increments: announce at most every 10 s or on change of state; don't announce every poll.
- Errors: render inside `role="alert"` (assertive) once; do not also put them in the polite region.
- Move focus to the h1 of a new full screen (Review → Pending → Receipt/Error) with `tabIndex={-1}`.
- Never announce "Paid" from anything other than an API `PAID` response.

### 8.5 Buttons and loading
- Disable on first tap (also `useRef` lock). Keep visible text while busy (`Sending…`), with spinner via `aria-busy="true"`.
- Reduced motion: spinner slows to static-feeling rotation; prefer a static `…` in text.

## 9. Visual system & contrast

Tokens: see [`packages/brand/README.md`](../../packages/brand/README.md). Deviations from the 03-frontend draft palette, made for WCAG AA:

| Draft | Contrast on white | Shipped | Contrast |
|---|---|---|---|
| success `#1F9D55` | 3.49:1 (fail) | `#17733F` | 5.90:1 |
| warning `#B7791F` | 3.64:1 (fail) | `#8A5A00` | 5.93:1 |
| danger `#C53030` | 5.47:1 | `#B42323` | 6.55:1 |
| muted `#6B7280` | 4.83:1 (on bg `#F6F7F9`: 4.51, no margin) | text-muted `#5B6270` (`#6B7280` kept as text-subtle) | 6.13:1 |
| primary `#2F5BEA`, ink `#14161A`, testnet `#FDE68A` | kept | — | — |

Contrast results (`node packages/brand/scripts/contrast.mjs --md`, WCAG 2.x; 4.5:1 text, 3:1 non-text):

| Theme | Foreground | Background | Ratio | Needs | Result | Use |
|---|---|---|---|---|---|---|
| light | text `#14161a` | bg `#f6f7f9` | 16.90:1 | 4.5:1 | PASS | body on page |
| light | text `#14161a` | surface `#ffffff` | 18.11:1 | 4.5:1 | PASS | body on card |
| light | text-muted `#5b6270` | bg `#f6f7f9` | 5.72:1 | 4.5:1 | PASS | secondary on page |
| light | text-muted `#5b6270` | surface `#ffffff` | 6.13:1 | 4.5:1 | PASS | secondary on card |
| light | text-muted `#5b6270` | surface-sunken `#eef0f3` | 5.37:1 | 4.5:1 | PASS | read-only field |
| light | text-subtle `#6b7280` | surface `#ffffff` | 4.83:1 | 4.5:1 | PASS | placeholder on input |
| light | primary `#2f5bea` | surface `#ffffff` | 5.52:1 | 4.5:1 | PASS | link / ghost button |
| light | primary `#2f5bea` | bg `#f6f7f9` | 5.15:1 | 4.5:1 | PASS | link on page |
| light | on-primary `#ffffff` | primary `#2f5bea` | 5.52:1 | 4.5:1 | PASS | primary button label |
| light | on-primary `#ffffff` | primary-hover `#2449c4` | 7.43:1 | 4.5:1 | PASS | primary button hover |
| light | primary `#2f5bea` | primary-subtle `#eaf0ff` | 4.84:1 | 4.5:1 | PASS | ghost button hover |
| light | text `#14161a` | primary-subtle `#eaf0ff` | 15.88:1 | 4.5:1 | PASS | selected row |
| light | success `#17733f` | surface `#ffffff` | 5.90:1 | 4.5:1 | PASS | success text |
| light | success `#17733f` | success-bg `#e6f4ec` | 5.20:1 | 4.5:1 | PASS | badge paid |
| light | warning `#8a5a00` | surface `#ffffff` | 5.93:1 | 4.5:1 | PASS | warning text |
| light | warning `#8a5a00` | warning-bg `#fdf3dc` | 5.37:1 | 4.5:1 | PASS | badge confirming |
| light | danger `#b42323` | surface `#ffffff` | 6.55:1 | 4.5:1 | PASS | error text |
| light | danger `#b42323` | danger-bg `#fdeaea` | 5.66:1 | 4.5:1 | PASS | badge review/failed |
| light | info `#2f5bea` | info-bg `#eaf0ff` | 4.84:1 | 4.5:1 | PASS | badge awaiting |
| light | neutral `#4a5160` | neutral-bg `#eef0f3` | 6.98:1 | 4.5:1 | PASS | badge expired |
| light | text-muted `#5b6270` | neutral-bg `#eef0f3` | 5.37:1 | 4.5:1 | PASS | disabled button label |
| light | text `#14161a` | success-bg `#e6f4ec` | 15.97:1 | 4.5:1 | PASS | alert success |
| light | text `#14161a` | warning-bg `#fdf3dc` | 16.41:1 | 4.5:1 | PASS | alert warning |
| light | text `#14161a` | danger-bg `#fdeaea` | 15.64:1 | 4.5:1 | PASS | alert danger |
| light | text `#14161a` | info-bg `#eaf0ff` | 15.88:1 | 4.5:1 | PASS | alert info |
| light | testnet-text `#3d2c00` | testnet-bg `#fde68a` | 10.82:1 | 4.5:1 | PASS | testnet banner |
| light | border-strong `#8a919e` | surface `#ffffff` | 3.17:1 | 3:1 | PASS | input border (non-text) |
| light | primary `#2f5bea` | surface `#ffffff` | 5.52:1 | 3:1 | PASS | focus ring (non-text) |
| light | (button) `#ffffff` | danger `#b42323` | 6.55:1 | 4.5:1 | PASS | danger button label |
| dark | text `#eceef2` | bg `#0f1115` | 16.27:1 | 4.5:1 | PASS | body on page |
| dark | text `#eceef2` | surface `#181b21` | 14.85:1 | 4.5:1 | PASS | body on card |
| dark | text-muted `#a3aab6` | bg `#0f1115` | 8.08:1 | 4.5:1 | PASS | secondary on page |
| dark | text-muted `#a3aab6` | surface `#181b21` | 7.38:1 | 4.5:1 | PASS | secondary on card |
| dark | text-muted `#a3aab6` | surface-sunken `#12151a` | 7.83:1 | 4.5:1 | PASS | read-only field |
| dark | text-subtle `#8f97a4` | surface `#181b21` | 5.86:1 | 4.5:1 | PASS | placeholder on input |
| dark | primary `#7d9bff` | surface `#181b21` | 6.57:1 | 4.5:1 | PASS | link / ghost button |
| dark | primary `#7d9bff` | bg `#0f1115` | 7.20:1 | 4.5:1 | PASS | link on page |
| dark | on-primary `#0b1020` | primary `#7d9bff` | 7.22:1 | 4.5:1 | PASS | primary button label |
| dark | on-primary `#0b1020` | primary-hover `#97afff` | 8.92:1 | 4.5:1 | PASS | primary button hover |
| dark | primary `#7d9bff` | primary-subtle `#1b2542` | 5.76:1 | 4.5:1 | PASS | ghost button hover |
| dark | text `#eceef2` | primary-subtle `#1b2542` | 13.01:1 | 4.5:1 | PASS | selected row |
| dark | success `#5fd08f` | surface `#181b21` | 8.96:1 | 4.5:1 | PASS | success text |
| dark | success `#5fd08f` | success-bg `#12301f` | 7.43:1 | 4.5:1 | PASS | badge paid |
| dark | warning `#f2c35b` | surface `#181b21` | 10.46:1 | 4.5:1 | PASS | warning text |
| dark | warning `#f2c35b` | warning-bg `#33270b` | 8.87:1 | 4.5:1 | PASS | badge confirming |
| dark | danger `#ff8a8a` | surface `#181b21` | 7.60:1 | 4.5:1 | PASS | error text |
| dark | danger `#ff8a8a` | danger-bg `#3a1717` | 7.04:1 | 4.5:1 | PASS | badge review/failed |
| dark | info `#7d9bff` | info-bg `#1b2542` | 5.76:1 | 4.5:1 | PASS | badge awaiting |
| dark | neutral `#b4bac5` | neutral-bg `#242830` | 7.58:1 | 4.5:1 | PASS | badge expired |
| dark | text-muted `#a3aab6` | neutral-bg `#242830` | 6.32:1 | 4.5:1 | PASS | disabled button label |
| dark | text `#eceef2` | success-bg `#12301f` | 12.31:1 | 4.5:1 | PASS | alert success |
| dark | text `#eceef2` | warning-bg `#33270b` | 12.59:1 | 4.5:1 | PASS | alert warning |
| dark | text `#eceef2` | danger-bg `#3a1717` | 13.75:1 | 4.5:1 | PASS | alert danger |
| dark | text `#eceef2` | info-bg `#1b2542` | 13.01:1 | 4.5:1 | PASS | alert info |
| dark | testnet-text `#fde68a` | testnet-bg `#4a3a05` | 8.88:1 | 4.5:1 | PASS | testnet banner |
| dark | border-strong `#6b7382` | surface `#181b21` | 3.61:1 | 3:1 | PASS | input border (non-text) |
| dark | primary `#7d9bff` | surface `#181b21` | 6.57:1 | 3:1 | PASS | focus ring (non-text) |
| dark | (button) `#1a0707` | danger `#ff8a8a` | 8.59:1 | 4.5:1 | PASS | danger button label |

## 10. Brand voice & tone

**Voice:** plain, calm, specific, honest. Like a careful cashier, not a crypto app.
- Say what happened, then whether money moved, then what to do.
- Numbers exact, with unit: `10.00 DEMOUSD`, `0 ETH`.
- Sentence case for headings and buttons. No exclamation marks. No emoji in UI.
- Name: "Ubay" (company/sponsor), "Ubay Wallet" (app). Never "UBAY", "UBay", "uBay".

| Do | Don't |
|---|---|
| Gas sponsored by Ubay – you pay 0 ETH | Gas fees may apply / Network fee: ~0.0001 ETH / You paid gas |
| Confirming payment… 2/5 | Payment successful! (before PAID) / Done / Transaction confirmed |
| Submitted – waiting to be included | Sent! / Pending forever spinners with no text |
| Nothing was sent and you were not charged. | Something went wrong. / Oops! / Error -32002 |
| Checking payment status… Please don't pay again. | Payment failed (when state is UNKNOWN) |
| TESTNET – no real value · DEMOUSD is a fictional token | Your funds / deposit / withdraw / cash out / secure your money |
| This is a throwaway test key stored only in this browser. | Your wallet is protected by military-grade encryption |
| Ask the merchant for a new invoice. | Contact support (there is none) |
| Fictional item unlocked | Order shipped |
| Smart account / operation (secondary: UserOperation) | UserOp, bundler, paymaster in primary text |

## 11. Open questions

1. ~~`packages/shared/ui-status.ts` vs `@ubay/brand/copy` — owner of label strings.~~ Resolved: `@ubay/shared` (`ui-status.ts`) is the single owner; `@ubay/brand/copy` was removed and both apps import from `@ubay/shared`.
2. LATE review copy assumes `reviewReason = LATE` is available in the wallet status payload.
