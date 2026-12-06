import { describe, expect, it } from 'vitest';
import {
  CHAINS,
  ENTRYPOINT_V08_ADDRESS,
  NotTestnetError,
  assertTestnet,
  chainConfigFromEnv,
  explorerUrl,
  getChainConfig,
  parseTestnetChainId,
} from '../src/index.js';

describe('assertTestnet', () => {
  it('accepts only 31337 and 84532', () => {
    expect(() => assertTestnet(31337)).not.toThrow();
    expect(() => assertTestnet(84532)).not.toThrow();
  });
  it.each([1, 8453, 10, 137, 11155111, 31338, 0, -1, NaN, '84532', null, undefined])('rejects %s', (id) => {
    expect(() => assertTestnet(id)).toThrow(NotTestnetError);
  });
  it('parses env strings', () => {
    expect(parseTestnetChainId('84532')).toBe(84532);
    expect(() => parseTestnetChainId('8453')).toThrow(NotTestnetError);
    expect(() => parseTestnetChainId(undefined)).toThrow(NotTestnetError);
  });
});

describe('chain config', () => {
  it('has the agreed confirmations and EntryPoint v0.8', () => {
    expect(CHAINS[31337].confirmations).toBe(2);
    expect(CHAINS[84532].confirmations).toBe(5);
    expect(CHAINS[84532].entryPoint).toBe('0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108');
    expect(CHAINS[31337].entryPoint).toBe(ENTRYPOINT_V08_ADDRESS);
  });
  it('allows overrides and refuses mainnet', () => {
    const c = getChainConfig(84532, { confirmations: 10, entryPoint: '0x0000000071727De22E5E9d8BAf0edAc6f37da032' });
    expect(c.confirmations).toBe(10);
    expect(c.entryPoint).toBe('0x0000000071727De22E5E9d8BAf0edAc6f37da032');
    expect(() => getChainConfig(8453)).toThrow(NotTestnetError);
    expect(() => getChainConfig(84532, { confirmations: 0 })).toThrow(RangeError);
  });
  it('reads env overrides', () => {
    const c = chainConfigFromEnv(31337, { CONFIRMATIONS: '3', ENTRYPOINT_VERSION: '0.7' });
    expect(c.confirmations).toBe(3);
    expect(c.entryPointVersion).toBe('0.7');
    expect(() => chainConfigFromEnv(31337, { ENTRYPOINT_ADDRESS: 'nope' })).toThrow();
  });
  it('builds Base Sepolia explorer links and none for anvil', () => {
    expect(explorerUrl(84532, { tx: '0xabc' })).toBe('https://sepolia.basescan.org/tx/0xabc');
    expect(explorerUrl(84532, { address: '0xdef' })).toBe('https://sepolia.basescan.org/address/0xdef');
    expect(explorerUrl(84532, { block: 12n })).toBe('https://sepolia.basescan.org/block/12');
    expect(explorerUrl(31337, { tx: '0xabc' })).toBeNull();
    expect(() => explorerUrl(1, { tx: '0xabc' })).toThrow(NotTestnetError);
  });
});
