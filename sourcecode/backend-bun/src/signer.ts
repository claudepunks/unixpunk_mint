import { ethers } from 'ethers';
import { config } from './config';

export const signerWallet = new ethers.Wallet(config.signerPrivateKey);

export const domain = {
  name: 'CPUNKS',
  version: '1',
  chainId: config.chainId,
  verifyingContract: config.contractAddress,
};

export const types = {
  MintAuth: [
    { name: 'minter', type: 'address' },
    { name: 'mintCodeHash', type: 'bytes32' },
  ],
};

export async function signMintAuth(minter: string, mintCodeHash: string): Promise<string> {
  return signerWallet.signTypedData(domain, types, { minter, mintCodeHash });
}
