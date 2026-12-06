import { describe, expect, it } from 'vitest';
import { decodeFunctionData, parseAbi, type PublicClient } from 'viem';
import { counterfactualAddress, simpleAccountFactoryArgs } from '../account/smartAccount';

const FACTORY = '0x13E9ed32155810FDbd067D4522C492D6f68E5944' as const;
const OWNER = '0xDd9F389fcb72192B95266b773e008a7858e3b265' as const;
const ACCOUNT = '0x2c46C83352EF0428364b3cf86bd8Ca1F19B915e5' as const;

function fakeClient(opts: { factoryCode: `0x${string}` }) {
  const calls: unknown[] = [];
  const client = {
    getCode: async () => opts.factoryCode,
    readContract: async (args: { address: string; functionName: string; args: readonly unknown[] }) => {
      calls.push(args);
      return ACCOUNT;
    },
  } as unknown as PublicClient;
  return { client, calls };
}

describe('counterfactualAddress', () => {
  it('reads factory.getAddress(owner, 0) on the configured factory', async () => {
    const { client, calls } = fakeClient({ factoryCode: '0x6080' });
    await expect(counterfactualAddress({ simpleAccountFactory: FACTORY }, client, OWNER)).resolves.toBe(ACCOUNT);
    expect(calls).toEqual([expect.objectContaining({ address: FACTORY, functionName: 'getAddress', args: [OWNER, 0n] })]);
  });

  it('refuses when the factory is not deployed (caller falls back, never a fake address)', async () => {
    const { client } = fakeClient({ factoryCode: '0x' });
    await expect(counterfactualAddress({ simpleAccountFactory: FACTORY }, client, OWNER)).rejects.toThrow(/not deployed/);
  });

  it('salt 0 matches the createAccount(owner, 0) factoryData the op uses', () => {
    const abi = parseAbi(['function createAccount(address owner, uint256 salt)']);
    const { factory, factoryData } = simpleAccountFactoryArgs({ simpleAccountFactory: FACTORY }, OWNER);
    expect(factory).toBe(FACTORY);
    expect(decodeFunctionData({ abi, data: factoryData }).args).toEqual([OWNER, 0n]);
  });
});
