import { describe, expect, it } from 'vitest';
import {
  compareBaseUnits,
  formatDemoUsd,
  formatUnits,
  parseBaseUnits,
  parseUnits,
  toBaseUnits,
} from '../src/index.js';

describe('parseUnits', () => {
  it('parses whole and fractional amounts with BigInt precision', () => {
    expect(parseUnits('10')).toBe(10_000_000n);
    expect(parseUnits('10.5')).toBe(10_500_000n);
    expect(parseUnits('9.90')).toBe(9_900_000n);
    expect(parseUnits('0.000001')).toBe(1n);
  });
  it('handles huge values without precision loss', () => {
    expect(parseUnits('123456789012345678901234567890.123456')).toBe(123456789012345678901234567890123456n);
  });
  it('supports negative values and other decimals', () => {
    expect(parseUnits('-0.1')).toBe(-100_000n);
    expect(parseUnits('1.5', 18)).toBe(1_500_000_000_000_000_000n);
    expect(parseUnits('7', 0)).toBe(7n);
  });
  it('rejects too many decimals, garbage, exponents', () => {
    expect(() => parseUnits('1.0000001')).toThrow(RangeError);
    expect(() => parseUnits('1e6')).toThrow(RangeError);
    expect(() => parseUnits('')).toThrow(RangeError);
    expect(() => parseUnits('abc')).toThrow(RangeError);
    expect(() => parseUnits('1,5')).toThrow(RangeError);
  });
  it('parseBaseUnits returns branded canonical strings and refuses negatives', () => {
    expect(parseBaseUnits('10.00')).toBe('10000000');
    expect(() => parseBaseUnits('-1')).toThrow(RangeError);
  });
});

describe('formatUnits', () => {
  it('formats without rounding', () => {
    expect(formatUnits(10_000_000n)).toBe('10');
    expect(formatUnits('9900000')).toBe('9.9');
    expect(formatUnits('1')).toBe('0.000001');
    expect(formatUnits('123456789012345678901234567890123456')).toBe('123456789012345678901234567890.123456');
  });
  it('pads to minFractionDigits and signs differences', () => {
    expect(formatUnits('9900000', 6, { minFractionDigits: 2 })).toBe('9.90');
    expect(formatUnits(-100_000n, 6, { minFractionDigits: 2 })).toBe('-0.10');
    expect(formatUnits('-100000', 6, { minFractionDigits: 2 })).toBe('-0.10');
    expect(formatUnits(100_000n, 6, { minFractionDigits: 2, signed: true })).toBe('+0.10');
    expect(formatUnits(0n, 6, { minFractionDigits: 2, signed: true })).toBe('0.00');
  });
  it('formatDemoUsd matches the UI format', () => {
    expect(formatDemoUsd('10000000')).toBe('10.00 DEMOUSD');
    expect(formatDemoUsd(90_000_000n)).toBe('90.00 DEMOUSD');
    expect(formatDemoUsd('10123456')).toBe('10.123456 DEMOUSD');
  });
  it('round-trips', () => {
    for (const s of ['0', '1', '0.000001', '10', '10.5', '999999999.999999']) {
      expect(formatUnits(parseUnits(s))).toBe(s);
    }
  });
  it('rejects non-integer strings', () => {
    expect(() => formatUnits('10.5')).toThrow(RangeError);
    expect(() => formatUnits('1e6')).toThrow(RangeError);
  });
});

describe('toBaseUnits / compareBaseUnits', () => {
  it('validates canonical form', () => {
    expect(toBaseUnits(5n)).toBe('5');
    expect(toBaseUnits('0')).toBe('0');
    expect(() => toBaseUnits('007')).toThrow(RangeError);
    expect(() => toBaseUnits(-1n)).toThrow(RangeError);
  });
  it('compares beyond Number.MAX_SAFE_INTEGER exactly', () => {
    expect(compareBaseUnits('9007199254740993', '9007199254740992')).toBe(1);
    expect(compareBaseUnits('10000000', '10000000')).toBe(0);
    expect(compareBaseUnits('9900000', '10000000')).toBe(-1);
  });
});
