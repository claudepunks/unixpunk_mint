// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";

/// @title CPUNKS
/// @notice ERC721 mint with backend-issued one-time hash/code.
/// @dev There is intentionally NO ownerMint/publicMint/adminMint backdoor.
/// @dev Token IDs are assigned pseudo-randomly from the remaining supply using a shuffle mapping.
contract CPUNKS is ERC721, Ownable, ReentrancyGuard, EIP712 {
    using Strings for uint256;

    uint256 public constant MINT_PRICE = 0.001111 ether;
    uint256 public constant MAX_PER_WALLET = 10;

    uint256 public immutable maxSupply;
    address public signer;
    address public treasury;

    uint256 public totalMinted;
    string private baseTokenURI;

    // mintCodeHash = keccak256(abi.encodePacked(mintCode))
    // This prevents the same backend-issued mint code from being used twice.
    mapping(bytes32 => bool) public usedMintCodeHash;

    mapping(address => uint256) public mintedByWallet;

    // Shuffle mapping for random token assignment.
    // It stores swaps between indexes and tokenIds, so we do not need to prefill 9999 values.
    mapping(uint256 => uint256) private availableTokens;

    bytes32 private constant MINT_AUTH_TYPEHASH = keccak256(
        "MintAuth(address minter,bytes32 mintCodeHash)"
    );

    event Minted(address indexed minter, uint256 indexed tokenId, bytes32 indexed mintCodeHash);
    event SignerUpdated(address indexed oldSigner, address indexed newSigner);
    event TreasuryUpdated(address indexed oldTreasury, address indexed newTreasury);
    event BaseURIUpdated(string newBaseURI);

    error WrongPrice();
    error SoldOut();
    error MaxPerWalletReached();
    error MintCodeAlreadyUsed();
    error InvalidSignature();
    error ZeroAddress();
    error WithdrawFailed();

    constructor(
        uint256 maxSupply_,
        string memory baseURI_,
        address signer_,
        address treasury_,
        address initialOwner_
    ) ERC721("CPUNKS", "CPUNKS") Ownable(initialOwner_) EIP712("CPUNKS", "1") {
        if (maxSupply_ == 0) revert SoldOut();
        if (signer_ == address(0) || treasury_ == address(0) || initialOwner_ == address(0)) {
            revert ZeroAddress();
        }

        maxSupply = maxSupply_;
        baseTokenURI = baseURI_;
        signer = signer_;
        treasury = treasury_;
    }

    function mintCodeHashOf(bytes32 mintCode) public pure returns (bytes32) {
        return keccak256(abi.encodePacked(mintCode));
    }

    function mintDigest(address minter, bytes32 mintCode) public view returns (bytes32) {
        bytes32 mintCodeHash = mintCodeHashOf(mintCode);
        return _hashTypedDataV4(
            keccak256(abi.encode(MINT_AUTH_TYPEHASH, minter, mintCodeHash))
        );
    }

    /// @notice Mint exactly one CPUNK using backend-issued mint code and backend signature.
    /// @param mintCode Secret random bytes32 returned by your backend after timestamp validation.
    /// @param signature EIP-712 signature from backend signer wallet.
    function mint(bytes32 mintCode, bytes calldata signature) external payable nonReentrant {
        if (msg.value != MINT_PRICE) revert WrongPrice();
        if (totalMinted >= maxSupply) revert SoldOut();
        if (mintedByWallet[msg.sender] >= MAX_PER_WALLET) revert MaxPerWalletReached();

        bytes32 mintCodeHash = mintCodeHashOf(mintCode);
        if (usedMintCodeHash[mintCodeHash]) revert MintCodeAlreadyUsed();

        if (ECDSA.recover(mintDigest(msg.sender, mintCode), signature) != signer) revert InvalidSignature();

        usedMintCodeHash[mintCodeHash] = true;

        uint256 tokenId = _pickRandomTokenId(mintCodeHash);

        unchecked {
            mintedByWallet[msg.sender] += 1;
            totalMinted += 1;
        }

        _safeMint(msg.sender, tokenId);

        emit Minted(msg.sender, tokenId, mintCodeHash);
    }

    /// @dev Picks a random currently-unminted tokenId from [1, maxSupply].
    /// Uses a lazy Fisher-Yates shuffle mapping, so every tokenId can be selected once.
    /// Note: this is pseudo-random and good for normal mint UX/testing, but not VRF-level randomness.
    function _pickRandomTokenId(bytes32 mintCodeHash) internal returns (uint256 tokenId) {
        uint256 remaining = maxSupply - totalMinted;
        if (remaining == 0) revert SoldOut();

        uint256 randomIndex = uint256(
            keccak256(
                abi.encodePacked(
                    block.prevrandao,
                    block.timestamp,
                    blockhash(block.number - 1),
                    msg.sender,
                    mintCodeHash,
                    totalMinted,
                    address(this)
                )
            )
        ) % remaining;

        tokenId = availableTokens[randomIndex];
        if (tokenId == 0) {
            tokenId = randomIndex + 1;
        }

        uint256 lastIndex = remaining - 1;
        uint256 lastTokenId = availableTokens[lastIndex];
        if (lastTokenId == 0) {
            lastTokenId = lastIndex + 1;
        }

        availableTokens[randomIndex] = lastTokenId;

        if (availableTokens[lastIndex] != 0) {
            delete availableTokens[lastIndex];
        }
    }

    function tokenURI(uint256 tokenId) public view override returns (string memory) {
        _requireOwned(tokenId);
        return string.concat(baseTokenURI, tokenId.toString(), ".json");
    }

    function setBaseURI(string calldata newBaseURI) external onlyOwner {
        baseTokenURI = newBaseURI;
        emit BaseURIUpdated(newBaseURI);
    }

    function setSigner(address newSigner) external onlyOwner {
        if (newSigner == address(0)) revert ZeroAddress();
        emit SignerUpdated(signer, newSigner);
        signer = newSigner;
    }

    function setTreasury(address newTreasury) external onlyOwner {
        if (newTreasury == address(0)) revert ZeroAddress();
        emit TreasuryUpdated(treasury, newTreasury);
        treasury = newTreasury;
    }

    function withdraw() external nonReentrant {
        address to = treasury;
        (bool ok, ) = to.call{value: address(this).balance}("");
        if (!ok) revert WithdrawFailed();
    }
}
