// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {Deploy} from "../script/Deploy.s.sol";
import {DeployBaseSepolia} from "../script/DeployBaseSepolia.s.sol";

contract DeployGuardTest is Test {
    function test_deployRefusesMainnet() public {
        Deploy d = new Deploy();
        vm.chainId(1);
        vm.expectRevert(bytes("REFUSING_NON_TEST_CHAIN: Deploy only runs on 31337 (anvil) or 84532 (Base Sepolia)"));
        d.run();
    }

    function test_baseSepoliaScriptRefusesAnvil() public {
        DeployBaseSepolia d = new DeployBaseSepolia();
        vm.chainId(31337);
        vm.expectRevert(bytes("REFUSING_NON_TEST_CHAIN: DeployBaseSepolia only runs on 84532"));
        d.run();
    }
}
