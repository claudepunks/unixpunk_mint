// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script} from "forge-std/Script.sol";
import {CPUNKS} from "../src/CPUNKS.sol";

contract DeployCPUNKS is Script {
    function run() external returns (CPUNKS cpunks) {
        uint256 deployerPrivateKey = vm.envUint("PRIVATE_KEY");
        uint256 maxSupply = vm.envUint("MAX_SUPPLY");
        string memory baseURI = vm.envString("BASE_URI");
        address signer = vm.envAddress("SIGNER_ADDRESS");
        address treasury = vm.envAddress("TREASURY_ADDRESS");
        address owner = vm.envAddress("OWNER_ADDRESS");

        vm.startBroadcast(deployerPrivateKey);
        cpunks = new CPUNKS(maxSupply, baseURI, signer, treasury, owner);
        vm.stopBroadcast();
    }
}
