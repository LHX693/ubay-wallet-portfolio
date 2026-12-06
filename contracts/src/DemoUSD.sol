// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/// @title DemoUSD (DEMOUSD)
/// @notice TESTNET-ONLY fictional token for the Ubay Wallet demo. It has no value.
///         6 decimals, so 10 DEMOUSD == 10_000_000 base units.
/// @dev Owner-only `mint` is the path used by the demo (buyer funding).
///      `faucet()` exists for convenience but is NOT used by the demo flow.
contract DemoUSD is ERC20, Ownable {
    uint256 public constant FAUCET_AMOUNT = 100e6;

    /// @notice Hard cap on the total amount the open faucet can ever mint.
    uint256 public immutable faucetMaxTotal;
    uint256 public faucetMinted;
    mapping(address => bool) public claimed;

    error AlreadyClaimed();
    error FaucetExhausted();

    constructor(address initialOwner, uint256 _faucetMaxTotal) ERC20("Demo USD", "DEMOUSD") Ownable(initialOwner) {
        faucetMaxTotal = _faucetMaxTotal;
    }

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external onlyOwner {
        _mint(to, amount);
    }

    /// @notice Optional open faucet: 100 DEMOUSD once per address, capped globally.
    function faucet() external {
        if (claimed[msg.sender]) revert AlreadyClaimed();
        if (faucetMinted + FAUCET_AMOUNT > faucetMaxTotal) revert FaucetExhausted();
        claimed[msg.sender] = true;
        faucetMinted += FAUCET_AMOUNT;
        _mint(msg.sender, FAUCET_AMOUNT);
    }
}
