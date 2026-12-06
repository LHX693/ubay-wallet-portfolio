// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Vm} from "forge-std/Vm.sol";

/// @notice Canonical ERC-4337 v0.8 addresses and their CREATE2 init code.
/// @dev The creation bytecode is read from eth-infinitism's own deployment artifacts at the
///      v0.8.0 tag (lib/account-abstraction/deployments/ethereum/*.json), so the CREATE2 address
///      via the deterministic deployer equals the address on every public chain (incl. Base Sepolia).
library Canonical {
    address internal constant CREATE2_DEPLOYER = 0x4e59b44847b379578588920cA78FbF26c0B4956C;

    address internal constant ENTRYPOINT_V08 = 0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108;
    /// salt from account-abstraction v0.8.0 hardhat.config.ts
    bytes32 internal constant SALT_ENTRYPOINT_V08 = 0x0a59dbff790c23c976a548690c27297883cc66b4c67024f9117b0238995e35e9;

    address internal constant SIMPLE_ACCOUNT_FACTORY_V08 = 0x13E9ed32155810FDbd067D4522C492D6f68E5944;
    /// hardhat-deploy `deterministicDeployment: true` => zero salt
    bytes32 internal constant SALT_FACTORY_V08 = bytes32(0);

    string internal constant ARTIFACTS = "/lib/account-abstraction/deployments/ethereum/";

    function _bytecode(Vm vm, string memory name) private view returns (bytes memory) {
        string memory json = vm.readFile(string.concat(vm.projectRoot(), ARTIFACTS, name, ".json"));
        return vm.parseJsonBytes(json, ".bytecode");
    }

    function entryPointInitCode(Vm vm) internal view returns (bytes memory) {
        return _bytecode(vm, "EntryPoint");
    }

    function factoryInitCode(Vm vm) internal view returns (bytes memory) {
        return abi.encodePacked(_bytecode(vm, "SimpleAccountFactory"), abi.encode(ENTRYPOINT_V08));
    }

    /// @notice Etch the canonical deterministic deployer and CREATE2-deploy EP + factory (test helper).
    function deployAll(Vm vm) internal returns (address entryPoint, address factory) {
        if (CREATE2_DEPLOYER.code.length == 0) {
            vm.etch(
                CREATE2_DEPLOYER,
                hex"7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffe03601600081602082378035828234f58015156039578182fd5b8082525050506014600cf3"
            );
        }
        if (ENTRYPOINT_V08.code.length == 0) {
            (bool ok,) = CREATE2_DEPLOYER.call(abi.encodePacked(SALT_ENTRYPOINT_V08, entryPointInitCode(vm)));
            require(ok && ENTRYPOINT_V08.code.length > 0, "EP deploy failed");
        }
        if (SIMPLE_ACCOUNT_FACTORY_V08.code.length == 0) {
            (bool ok,) = CREATE2_DEPLOYER.call(abi.encodePacked(SALT_FACTORY_V08, factoryInitCode(vm)));
            require(ok && SIMPLE_ACCOUNT_FACTORY_V08.code.length > 0, "factory deploy failed");
        }
        return (ENTRYPOINT_V08, SIMPLE_ACCOUNT_FACTORY_V08);
    }
}
