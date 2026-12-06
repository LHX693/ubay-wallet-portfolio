// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Deploy} from "./Deploy.s.sol";

/// @notice Base Sepolia deployment. Refuses any chainId other than 84532.
///
///   forge script script/DeployBaseSepolia.s.sol --rpc-url base_sepolia --broadcast --verify
///
/// Required env: DEPLOYER_PK, SPONSOR_SIGNER_ADDRESS. Optional: PAYMASTER_DEPOSIT_WEI (default 0.05 ether),
/// FAUCET_MAX_TOTAL. EntryPoint v0.8 must already exist at its canonical address; the canonical
/// SimpleAccountFactory is CREATE2-deployed only if missing.
contract DeployBaseSepolia is Deploy {
    function run() external override returns (Result memory) {
        require(block.chainid == BASE_SEPOLIA_CHAIN_ID, "REFUSING_NON_TEST_CHAIN: DeployBaseSepolia only runs on 84532");
        return _deploy();
    }
}
