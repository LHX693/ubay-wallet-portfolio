# @ubay/sim — local ERC-4337 simulator (TEST ONLY)

anvil (chainId 31337, 1 s blocks) + the Ubay contracts + the Alto bundler, running as local
processes (no Docker). DEMOUSD is a fictional token with no value. Every key in this package is
either one of anvil's public default keys or a throwaway generated key. Never use them on a
real network.

## Prerequisites

- Foundry (`anvil`, `forge`). The scripts look in `~/.foundry/bin` first, then `PATH`. Tested with 1.10.1.
- Node ≥ 22 (tested on v26) and pnpm.
- `pnpm install` (installs `@pimlico/alto` 0.0.21, `permissionless` 0.5.2 and `viem` 2.58.10).
  Contract dependencies are vendored in `contracts/lib` by `forge install`.
- Ports 8545 (anvil) and 4337 (Alto) must be free.

## Commands

| Command | What it does / proves |
|---|---|
| `pnpm sim:up` | Starts anvil and runs `contracts/script/Deploy.s.sol`. The script deploys **EntryPoint v0.8 at its canonical address `0x4337084D…f108`** and the **canonical SimpleAccountFactory `0x13E9ed32…5944`**. Both are CREATE2 deployments through the deterministic deployer with eth-infinitism's v0.8.0 bytecode, so the addresses and code match Base Sepolia. The script also deploys DemoUSD and the VerifyingPaymaster, then deposits 10 ETH for the paymaster. It then starts Alto on :4337 for that EntryPoint and writes `.state/sim.json`, which holds the URLs, addresses and TEST keys. It takes about 10 s. |
| `pnpm sim:down` | Stops anvil and Alto (using the PIDs in `sim.json`) and marks the state `running: false`. |
| `pnpm seed-buyer` | Generates a TEST buyer owner key, computes its **counterfactual** SimpleAccount (`factory.getAddress(owner, 0)`) and mints 100 DEMOUSD to it. The account is not deployed, and the owner and the account have 0 ETH. Saves the key to `sim.json`. |
| `pnpm seed-buyer --owner-pk 0x…` | Same, but for a given owner key (for example the wallet's `VITE_TEST_SIGNER_PK`). |
| `pnpm seed-buyer --account 0x…` | Mints 100 DEMOUSD straight to an already-computed smart account address (for a browser-generated key). `--amount <DEMOUSD>` overrides 100. |
| `pnpm sim:pay-demo` | End-to-end smoke test with no API. Builds `execute(DEMOUSD, 0, transfer(receiver, 10 DEMOUSD))` and lets the **local paymaster signer** produce `paymasterData`. The first op carries `factory`/`factoryData`. Sends the op through Alto, waits for `eth_getUserOperationReceipt`, cross-checks `UserOperationEvent` on the node, and asserts: success, buyer −10, receiver +10, buyer account and owner ETH = 0, and paymaster deposit down by exactly `actualGasCost`. Output goes to `.state/last-smoke.txt`. `--to`/`--amount` are optional. |
| `pnpm sim:inner-revert` | AT-03. A sponsored transfer of 1000 DEMOUSD, sent with fixed gas because estimation would refuse it. Proves that outer tx `status=success` comes with `UserOperationEvent.success=false` and `UserOperationRevertReason` = `ERC20InsufficientBalance`. No funds move, and the paymaster is still charged. |
| `pnpm sim:pending [--hold 5] [--leave-paused] [--resume]` | AT-02. Pauses anvil mining (`evm_setIntervalMining 0` + automine off) and sends an op. Alto returns a hash while the receipt stays `null` and the tx sits in the pool. Then it resumes mining and shows inclusion. |
| `pnpm sim:reorg` | AT-14. Takes `evm_snapshot`, includes an op, waits one more block, then runs `evm_revert` and mines empty blocks. Proves that the node tx receipt disappears, the block hash at the inclusion height changes and balances roll back. **Alto keeps reporting the old receipt** (cache), so the worker must cross-check with the node. Alto keeps working afterwards. |

Recommended order: `sim:up` → `seed-buyer` → `sim:pay-demo` → (failure helpers) → `sim:down`.

## Paymaster signer helper (`src/paymasterSigner.ts`)

The `/sponsor` endpoint (services/api) can reuse it via `import { signPaymasterData } from "@ubay/sim/paymasterSigner"`.

```ts
signPaymasterData(args: {
  userOperation: SponsorableUserOperation // unpacked v0.7/v0.8 op: sender, nonce, factory?, factoryData?,
                                          // callData, callGasLimit, verificationGasLimit, preVerificationGas,
                                          // maxFeePerGas, maxPriorityFeePerGas,
                                          // paymasterVerificationGasLimit? (default 100_000n),
                                          // paymasterPostOpGasLimit? (default 0n)
  paymaster: Address                      // VerifyingPaymaster address
  chainId: number                         // 31337 | 84532
  signer: Account | Hex                   // SPONSOR_SIGNER_PK (or a viem LocalAccount)
  validUntil?: number                     // unix s, default now+120
  validAfter?: number                     // unix s, default now-30
}): Promise<{
  paymaster: Address
  paymasterData: Hex                      // abi.encode(uint48 validUntil, uint48 validAfter) ++ 65-byte sig
  paymasterVerificationGasLimit: bigint
  paymasterPostOpGasLimit: bigint
  validUntil: number; validAfter: number
  hash: Hex                               // VerifyingPaymaster.getHash(...) before EIP-191 prefix
}>
```

- The result spreads directly into a UserOperation and is also the ERC-7677 `pm_getPaymasterData` result shape.
- **Sign last.** The signature covers every op field except `signature` and `paymasterData` (including all gas limits and fees), so sign only after gas estimation. If anything changes afterwards, the op fails with `AA34 signature error`.
- `getPaymasterStubData(paymaster)` returns estimation-time fields: realistic size and a dummy signature that the contract treats as `SIG_VALIDATION_FAILED` without reverting.
- `getPaymasterHash(...)` mirrors `VerifyingPaymaster.getHash` for tests.

## Other exports

- `@ubay/sim` re-exports constants (EntryPoint/factory addresses, `CONFIRMATIONS_REQUIRED = {31337: 2, 84532: 5}`, ports), state helpers (`readState()`), the harness (`snapshot`, `revertTo`, `mine`, `pauseMining`, `resumeMining`, `reorg`, `setBalance`) and clients (`sponsoredClient`, `buyerAccount`).
- Logs: `.state/anvil.log`, `.state/alto.log`.

## Notes

- Alto runs with `--safe-mode false`, because anvil lacks the geth tracer that ERC-7562 rule checks need, and with `--enable-debug-endpoints`.
- The account nonce key is fixed at 0 (`nonceKey: 0n`). permissionless otherwise uses a timestamp-derived key.
- The deploy script refuses any chainId other than 31337 or 84532.
