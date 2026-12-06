# Ubay Design QA Checklist (P0)

Review `apps/wallet` (:5173) and `apps/merchant` (:5174) against [`PRODUCT_DESIGN.md`](./PRODUCT_DESIGN.md).
Mark each item ✅ / ❌ / n/a and link a screenshot for every ❌. Test in Chrome + Safari (or WebKit), light **and** dark (`prefers-color-scheme`), at **360×740**, 414×896 and 1280×800.

Fixtures to drive states: mock-api / `sim/` scenarios for exact pay, CONFIRMING 1/5→5/5, PAID, UNDERPAID, OVERPAID, LATE, EXPIRED, INCLUDED_REVERTED, DROPPED, UNKNOWN/submit timeout, every `SPONSOR_*` code, `INVOICE_EXPIRED`, `WRONG_CHAIN`, `SENDER_MISMATCH`, invalid link, extra payment after PAID.

## 1. Testnet honesty (blocker)
- [ ] `TESTNET – no real value` banner visible on **every** route of both apps: home, pay/review, pending, receipt, review, every error, checkout (all states), dashboard, invoice detail, settings, 404.
- [ ] Banner is sticky: still visible after scrolling to the bottom at 360 px.
- [ ] Banner cannot be dismissed or hidden by a modal/sheet (sheet sits below it or banner stays on top).
- [ ] Banner uses `.ubay-banner--testnet` and is not an `alert` (no repeated screen reader interruptions).
- [ ] DEMOUSD described as fictional / no value somewhere on first wallet screen and checkout (banner suffix or meta text).
- [ ] No real-money words: deposit, withdraw, cash out, funds are safe, USD (except in "DEMOUSD").
- [ ] Fulfillment says "Fictional item unlocked" / "Golden Badge unlocked", never "shipped".

## 2. Never say Paid early (blocker)
- [ ] "Paid", "Complete", "Success", "Done", green colour and ✓ appear **only** when API invoice state is `PAID` — check pending, confirming 5/5, UNKNOWN, NEEDS_REVIEW, activity list, checkout, dashboard row.
- [ ] Confirming 5/5 still reads "Confirming 5/5" until the API flips to PAID.
- [ ] Receiving a userOpHash shows "Submitted – waiting to be included", not Paid/Confirmed.
- [ ] Checkout during CONFIRMING shows "Confirming x/N" and keeps the item locked.
- [ ] NEEDS_REVIEW wallet copy: "Payment received – merchant is reviewing" (no "Paid").
- [ ] Live region never announces "Paid" before `PAID`.
- [ ] Unit test exists asserting non-PAID labels don't match `/paid|complete|success/i`.

## 3. Gas wording (blocker)
- [ ] Review screen row: "Gas — Sponsored by Ubay – you pay 0 ETH".
- [ ] Receipt row: "Gas paid by — Ubay (sponsor) – you paid 0 ETH".
- [ ] Home shows "0 ETH" with "You don't need ETH – Ubay sponsors gas for invoice payments."
- [ ] No string anywhere implies the buyer paid or may pay gas: search both apps for `fee`, `gas`, `ETH` and read every hit (`grep -rniE "fee|gas|\bETH\b" apps/*/src`).
- [ ] No "pay gas yourself" / self-paid fallback button on any sponsorship error.
- [ ] Every sponsorship error says "Nothing was sent and you were not charged."

## 4. Copy accuracy
- [ ] Headings/bodies/actions for `SPONSOR_DENIED_CALLDATA`, `SPONSOR_CAP_EXCEEDED`, `SPONSOR_BUDGET_EXHAUSTED`, `SPONSOR_UNAVAILABLE` match spec §5 W6 word for word.
- [ ] `INVOICE_EXPIRED`, `WRONG_CHAIN`, `SENDER_MISMATCH`, invalid link, not found, REVERTED, DROPPED match spec.
- [ ] "Nothing was sent" appears only where known true; UNKNOWN / post-sign timeout shows "Checking payment status… Please don't pay again."
- [ ] Each error shows `Code: <CODE>` as meta text and exactly one primary action.
- [ ] Only `SPONSOR_UNAVAILABLE`, `INCLUDED_REVERTED`, `DROPPED`, pre-sign network error offer "Try again"; Try again lands on Review (no auto re-sign).
- [ ] Insufficient balance: "Not enough DEMOUSD. You have 4.00, this invoice needs 10.00." and button disabled.
- [ ] Amounts: always 2 decimals + unit, from base units (`10000000` → `10.00 DEMOUSD`); diff signed (`+0.10`, `−0.10`, `0.00`).
- [ ] Amount/recipient/merchant come from the API; adding `?amount=1` to the pay URL changes nothing.
- [ ] Brand name spelled "Ubay" / "Ubay Wallet"; never UBAY/UBay/uBay. No exclamation marks, no emoji.
- [ ] Confirmation N comes from the API (change `required` in fixture → UI follows).

## 5. Payment safety UX
- [ ] Sign & Pay disables on first tap; double-click/rapid Enter creates one attempt.
- [ ] Reload during SUBMITTED/CONFIRMING returns to Pending with no pay button.
- [ ] Reload after SIGNED resubmits same op (same hash shown), no signature prompt.
- [ ] Countdown hits 0 → Expired screen and button disabled in the same tick.
- [ ] Wrong chain/token or sender mismatch blocks signing (button not rendered or disabled with reason).
- [ ] Technical details collapsed by default; shows paymaster "Ubay test paymaster", nonce, EntryPoint, calldata.

## 6. Contrast & colour
- [ ] `node packages/brand/scripts/contrast.mjs` passes (58/58).
- [ ] Apps use `--ubay-color-*` tokens; no hard-coded hex in app CSS except QR (`grep -rnE "#[0-9a-fA-F]{3,6}\b" apps/*/src --include=*.css`).
- [ ] Spot-check with devtools/axe: body text ≥ 4.5:1, badges ≥ 4.5:1, input borders/focus ≥ 3:1 in both themes.
- [ ] Status never conveyed by colour alone: every badge has text + dot/icon.
- [ ] QR code renders dark-on-white in dark mode and scans.
- [ ] Windows High Contrast / forced-colors: focus still visible, buttons readable.

## 7. Focus & keyboard
- [ ] Full keyboard path: Tab from page load → Show full address → Technical details → Sign & Pay → (Enter) → Pending, without a mouse.
- [ ] Every interactive element shows `--ubay-focus-ring` on `:focus-visible`; nothing has `outline: none` without replacement.
- [ ] Focus moves to the new screen's h1 on Review → Pending → Receipt/Error.
- [ ] Dialogs (Reset test signer) trap focus, close on Esc, return focus to trigger.
- [ ] Tab order matches visual order; no focusable hidden elements.

## 8. Screen reader & live regions
- [ ] One polite live region at app root; status changes announced once (not on every poll).
- [ ] Countdown announced only at 5:00, 1:00 and expiry.
- [ ] Errors in `role="alert"`, announced once.
- [ ] Addresses/hashes: visible text truncated, full value in `aria-label` and `title`.
- [ ] Copy buttons labelled "Copy smart account address" / "Copy operation hash"; "Copied" announced.
- [ ] QR has alt text; logo SVGs `aria-hidden` when next to visible text "Ubay Wallet".
- [ ] `<progress>` has an accessible name and visible "x/N" text.

## 9. Mobile 360 px & responsive
- [ ] No horizontal scroll on any wallet/checkout screen at 360 px (check long addresses, hero amount, error codes, Technical details calldata).
- [ ] Hero amount fits on one line at 360 px (`.ubay-amount--hero` shrinks).
- [ ] Touch targets ≥ 44×44 px (buttons, Copy, disclosure toggles).
- [ ] Inputs use 16 px font (no iOS zoom).
- [ ] Primary action visible without scrolling on Review at 360×740 or sticky at bottom.
- [ ] Dashboard table becomes cards < 640 px; no clipped columns.
- [ ] Landscape 740×360: banner + content still usable.

## 10. States coverage
- [ ] Every screen has designed loading (skeleton/spinner + text), empty, error and success states — none show raw JSON, `undefined`, `NaN`, `0.00` placeholders or stack traces.
- [ ] Dashboard empty state copy and CTA present.
- [ ] Network error on poll doesn't flip the screen to an error; it retries quietly and keeps last known state.

## 11. Motion
- [ ] `prefers-reduced-motion: reduce` → no spinning/pulsing (badge dot static, progress bar jumps), text "…" still communicates busy.
- [ ] No animation > 320 ms on state changes; nothing flashes > 3×/s.

## 12. Brand
- [ ] Wallet header uses the Ubay mark/lockup from `@ubay/brand/logo` (not a font "U" or emoji).
- [ ] Merchant uses neutral "Demo Shop" wordmark, visually distinct from Ubay; "Payments by Ubay Wallet (testnet)" at most in footer.
- [ ] Favicon: Ubay mark on wallet; neutral icon on merchant.
- [ ] Both apps import `@ubay/brand/tokens.css` then `@ubay/brand/base.css` before app CSS.

## Sign-off
| Area | Wallet | Merchant | Reviewer / date |
|---|---|---|---|
| Blockers (§1–3) | | | |
| Copy (§4–5) | | | |
| Accessibility (§6–8) | | | |
| Responsive (§9) | | | |
| States, motion, brand (§10–12) | | | |
