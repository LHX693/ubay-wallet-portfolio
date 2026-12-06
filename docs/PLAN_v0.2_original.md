# Ubay Wallet | Demo Development Plan v0.2

P0 goal: A buyer with zero test ETH pays a 10 DEMOUSD invoice using a smart wallet. Ubay sponsors the gas. The merchant independently verifies the transfer and records fulfillment exactly once.

This is a testnet product prototype, not a production wallet. DEMOUSD is a fictional ERC-20 token with no monetary value. Ubay Wallet owns the signing experience; the merchant checkout owns the invoice, payment verification, and fulfillment decision.

## 1. End-to-end demo
1. Create an invoice. The merchant creates a 10 DEMOUSD order. The backend assigns a unique test receiving address, records the expected buyer account, and sets an expiry time.
2. Review and sign. The buyer opens Ubay Wallet, sees a balance of 100 DEMOUSD and 0 test ETH, and reviews the network, amount, recipient, and "Gas sponsored by Ubay." The buyer signs locally using a test signer. The backend never receives the private key or recovery phrase.
3. Submit the payment. The app submits the signed ERC-4337 UserOperation through a bundler. The paymaster sponsors only an approved payment. The checkout shows Confirming, not Paid, when it receives an operation hash.
4. Verify and fulfill. The backend finds the operation's outcome, checks the actual token transfer against the invoice, and waits for the configured confirmation requirement. It then marks the invoice Paid and creates one fulfillment record. The merchant can open the transaction in a block explorer.

## 2. Build scope
- Wallet UI: Show network, smart account address, token balance, payment review, and a receipt. Disable repeat submission while an attempt is unresolved. After reload, recover the existing attempt from the backend rather than asking the buyer to sign again.
- Checkout API: Create and read invoices, start or resume an attempt, and expose payment status. Store the invoice ID, buyer, receiving address, chain ID, token contract, amount in integer base units, and expiry. Keep payment attempts and verified transfers as separate records.
- Sponsorship: Reuse an existing ERC-4337 smart account and a compatible bundler/paymaster. Sponsor only the intended account's single approved transfer to an active invoice address, for the quoted token and amount. Reject arbitrary calls and batches in P0. Enforce a per-operation cap and an overall budget; if sponsorship is unavailable, show a clear error and do not silently charge the buyer.
- Reconciliation worker: Poll the operation and chain receipts; provider notifications can trigger a check but are not proof of payment. Check UserOperation success, not just success of the bundler's outer transaction. Match the actual transfer by chain, token contract, sender, recipient, and amount. Deduplicate transfers by chain ID + transaction hash + log index. Update the invoice and insert a uniquely keyed fulfillment record in one database transaction.
- Merchant view: Show expected amount, verified amount, difference, payment attempts, and exception reason. Use demo fulfillment only, such as unlocking a fictional purchase; no real goods are shipped.

Proposed stack: React + TypeScript, Node.js, and SQLite for the single-instance demo. Build a local simulator first, then run on Base Sepolia, chain ID 84532. Before integration, verify that the chosen account, bundler and paymaster support the same network and EntryPoint version.

## 3. Payment and retry rules
- Awaiting payment → Confirming → Paid is the happy path. A failed attempt does not pay the invoice; a new attempt is allowed only after the previous outcome is resolved. If a submit request times out, recover the original attempt using the saved operation reference or reconcile on-chain before permitting a fresh signature.
- Underpaid, overpaid, or late: Keep the verified receipt for reconciliation. In P0, send it to Needs review, with no automatic top-up, refund, or fulfillment. If another genuine payment arrives on an already-paid invoice, keep it as a separate exception without changing the original fulfillment.
- Wrong chain, token, sender or destination: Do not credit the invoice. A token symbol or screenshot is not evidence of payment.
- Confirmations: Document the testnet confirmation rule separately from production finality. If the transfer disappears from the canonical chain before that threshold, do not mark the invoice paid.

## 4. Release acceptance
| Test | Expected result |
|---|---|
| Zero test ETH; exact payment | Buyer's DEMOUSD balance goes from 100 to 90, merchant receives 10, sponsor pays gas, one fulfillment record exists. |
| Operation submitted but not confirmed | Checkout stays Confirming; no fulfillment. |
| Outer transaction succeeds, buyer operation fails | Invoice is not marked Paid. |
| Valid receipt for 9.90, 10.10, or a late payment | Actual amount is recorded; exception is visible; no automatic fulfillment. |
| Same receipt processed twice or by two workers | One receipt record and one fulfillment. |
| Browser reload or submission timeout | Original attempt is recovered; no automatic second payment. |
| A second genuine transfer arrives after payment | Both transfers are recorded; the second is flagged; fulfillment remains one. |
| Nonapproved call or sponsorship cap exceeded | Sponsorship is denied; no fallback charge to the buyer. |

## 5. Milestones and handoff
1. Local simulator: Build the wallet, checkout and merchant view; run the acceptance matrix against fixtures.
2. Testnet integration: Run one sponsored payment and one rejected sponsorship attempt. Save the transaction evidence and observed results.
3. Handoff: Deliver the source, setup instructions, test report, and a 90-second walkthrough showing who signed, who paid gas, and why the merchant released the order.

P1: Add EIP-7702 to demonstrate keeping an existing address, limited session keys for Dream Town, and operator-approved top-ups and refunds. Out of scope for P0: mainnet, real customer funds, VCC issuance, and cross-chain transfers.

Current status: Planning only. No code has been implemented, tested or deployed.
