// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {Vm} from "forge-std/Vm.sol";
import {CPUNKS} from "../src/CPUNKS.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";

contract CPUNKSTest is Test {
    CPUNKS cpunks;

    uint256 signerPk = 0xA11CE;
    address signer;
    address user = address(0xBEEF);
    address owner = address(0xCAFE);
    address treasury = address(0xD00D);

    function setUp() public {
        signer = vm.addr(signerPk);
        cpunks = new CPUNKS(9999, "ipfs://example/", signer, treasury, owner);
        vm.deal(user, 100 ether);
    }

    function signMint(address minter, bytes32 mintCode) internal view returns (bytes memory sig) {
        bytes32 digest = cpunks.mintDigest(minter, mintCode);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(signerPk, digest);
        sig = abi.encodePacked(r, s, v);
    }

    function testSignatureHelperMatchesContract() public view {
        bytes32 mintCode = keccak256("secret-code-1");
        bytes memory sig = signMint(user, mintCode);
        assertEq(cpunks.signer(), signer);
        assertEq(ECDSA.recover(cpunks.mintDigest(user, mintCode), sig), signer);
    }

    function testMintWithValidCodeAndSignature() public {
        bytes32 mintCode = keccak256("secret-code-1");
        bytes memory sig = signMint(user, mintCode);
        uint256 price = cpunks.MINT_PRICE();

        vm.startPrank(user);
        cpunks.mint{value: price}(mintCode, sig);
        vm.stopPrank();

        assertEq(cpunks.totalMinted(), 1);
        assertEq(cpunks.balanceOf(user), 1);
        assertEq(cpunks.mintedByWallet(user), 1);
    }

    function testCannotReuseSameCode() public {
        bytes32 mintCode = keccak256("secret-code-1");
        bytes memory sig = signMint(user, mintCode);
        uint256 price = cpunks.MINT_PRICE();

        vm.startPrank(user);
        cpunks.mint{value: price}(mintCode, sig);
        assertTrue(cpunks.usedMintCodeHash(cpunks.mintCodeHashOf(mintCode)));
        vm.expectRevert(CPUNKS.MintCodeAlreadyUsed.selector);
        cpunks.mint{value: price}(mintCode, sig);
        vm.stopPrank();
    }

    function testRandomTokenIdsAreUnique() public {
        uint256 amount = 20;
        uint256 price = cpunks.MINT_PRICE();
        uint256[] memory mintedTokenIds = new uint256[](amount);

        for (uint256 i = 0; i < amount; i++) {
            address minter = address(uint160(0x1000 + i));
            vm.deal(minter, 10 ether);

            bytes32 mintCode = keccak256(abi.encodePacked("secret-code-", i));
            bytes memory sig = signMint(minter, mintCode);

            vm.recordLogs();
            vm.prank(minter);
            cpunks.mint{value: price}(mintCode, sig);

            Vm.Log[] memory entries = vm.getRecordedLogs();
            // Event order: Transfer, Minted. Minted topics: [sig, minter, tokenId, mintCodeHash]
            mintedTokenIds[i] = uint256(entries[1].topics[2]);

            assertEq(cpunks.ownerOf(mintedTokenIds[i]), minter);
        }

        assertEq(cpunks.totalMinted(), amount);

        for (uint256 i = 0; i < amount; i++) {
            for (uint256 j = i + 1; j < amount; j++) {
                assertTrue(mintedTokenIds[i] != mintedTokenIds[j], "duplicate tokenId");
            }
        }
    }
}
