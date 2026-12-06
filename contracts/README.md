# contracts/ (Foundry) — TESTNET ONLY

- `src/DemoUSD.sol`: the fictional "Demo USD" (DEMOUSD) token, with 6 decimals, an owner-only `mint` and an optional capped `faucet()`. The demo flow does not use the faucet.
- `src/paymaster/VerifyingPaymaster.sol`: a port of the eth-infinitism v0.7 sample to EntryPoint v0.8 (the v0.8.0 tag does not ship one). `paymasterData` is `abi.encode(uint48 validUntil, uint48 validAfter) ++ sig`. It provides `setVerifyingSigner` (owner only), plus `deposit` and `withdrawTo` from `BasePaymaster`.
- `script/Deploy.s.sol`: runs on 31337 and 84532 only. It CREATE2-deploys the canonical EntryPoint v0.8 (local only) and the canonical SimpleAccountFactory if they are missing, deploys DemoUSD and the paymaster, funds the paymaster deposit and writes `deployments/<chainId>.json`.
- `script/DeployBaseSepolia.s.sol`: runs on 84532 only and requires `DEPLOYER_PK` and `SPONSOR_SIGNER_ADDRESS`. Usage: `forge script script/DeployBaseSepolia.s.sol --rpc-url base_sepolia --broadcast --verify`.
- `script/Canonical.sol`: canonical addresses, salts and init code, read from `lib/account-abstraction/deployments/ethereum/*.json` at tag v0.8.0.

```
forge build && forge test
```

Dependencies (in `lib/`, installed with `forge install --no-git`):

- `eth-infinitism/account-abstraction@v0.8.0`
- `OpenZeppelin/openzeppelin-contracts@v5.1.0`
- `forge-std`
