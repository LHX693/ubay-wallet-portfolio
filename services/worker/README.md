# services/worker — USER-OWNED

This folder belongs to the user, who writes the reconciliation worker here (reconciler, receiving-address
scanner and expirer loops, each with its own lease). Agents must not add code to it.

Until it exists, `packages/mock-api` simulates the worker's effects (timer mode) or runs a small
single-process poller against the local chain (`MOCK_CHAIN=sim`). Neither is a reference implementation.

## Contract

Import enums and types from **`@ubay/shared`** (`InvoiceState`, `AttemptState`, `TransferClassification`,
`ReviewReason`, `TransferSource`, `BaseUnits` helpers, `getChainConfig` / `assertTestnet`, `Clock`).
The worker writes the rows that `services/api` serves through `InvoiceSchema`, `AttemptSchema`,
`VerifiedTransferSchema`, `FulfillmentSchema` and `AuditEventSchema`, so it must only produce values
those schemas accept.

Specs: [docs/sections/02-backend-and-reconciliation.md](../../docs/sections/02-backend-and-reconciliation.md) §2 (state machines),
§4 (worker loops, leases, the final transaction), §5 (timeouts and recovery), §6 (expiry, grace, late payments),
and [docs/sections/01-chain-and-sponsorship.md](../../docs/sections/01-chain-and-sponsorship.md) §5–§6 (receipt verification, finality, reorgs).

## What it must do (summary)

| Loop | Responsibility | Moves |
|---|---|---|
| reconciler | `eth_getUserOperationReceipt`, cross-check `UserOperationEvent` on the node, confirmation depth (2 on 31337, 5 on 84532) + block-hash re-check, classify Transfer logs, one final transaction | A7–A12, I2, I3, I6–I10 |
| scanner | `eth_getLogs` Transfer to watched receiving addresses (no token filter) | I4, I8–I11 |
| expirer | expire AWAITING_PAYMENT invoices with no unresolved attempt; abandon CREATED attempts | I5, A13 |

Wrong sender / token / destination → a `verified_transfers` row classified `UNMATCHED_*` with
`invoice_id = NULL` and `candidate_invoice_id` set; the invoice is unchanged. Only PAID creates a fulfillment.
