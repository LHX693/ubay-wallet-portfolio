// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {DemoUSD} from "../src/DemoUSD.sol";

contract DemoUSDTest is Test {
    DemoUSD token;
    address owner = makeAddr("owner");
    address alice = makeAddr("alice");

    function setUp() public {
        token = new DemoUSD(owner, 200e6);
    }

    function test_metadata() public view {
        assertEq(token.name(), "Demo USD");
        assertEq(token.symbol(), "DEMOUSD");
        assertEq(token.decimals(), 6);
        assertEq(token.owner(), owner);
        assertEq(token.totalSupply(), 0);
    }

    function test_ownerMint() public {
        vm.prank(owner);
        token.mint(alice, 100e6);
        assertEq(token.balanceOf(alice), 100_000_000);
    }

    function test_mintToCounterfactualAddress() public {
        address undeployed = address(0xC0FFEE);
        assertEq(undeployed.code.length, 0);
        vm.prank(owner);
        token.mint(undeployed, 100e6);
        assertEq(token.balanceOf(undeployed), 100e6);
    }

    function test_nonOwnerMintReverts() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        token.mint(alice, 1);
    }

    function test_transfer() public {
        vm.prank(owner);
        token.mint(alice, 100e6);
        vm.prank(alice);
        token.transfer(owner, 10e6);
        assertEq(token.balanceOf(alice), 90e6);
        assertEq(token.balanceOf(owner), 10e6);
    }

    function test_faucetOncePerAddressAndCapped() public {
        vm.prank(alice);
        token.faucet();
        assertEq(token.balanceOf(alice), 100e6);
        vm.prank(alice);
        vm.expectRevert(DemoUSD.AlreadyClaimed.selector);
        token.faucet();

        vm.prank(makeAddr("bob"));
        token.faucet();
        vm.prank(makeAddr("carol"));
        vm.expectRevert(DemoUSD.FaucetExhausted.selector);
        token.faucet();
    }
}
