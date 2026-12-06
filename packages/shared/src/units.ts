/**
 * Amounts are decimal integer strings in base units ("10000000" = 10 DEMOUSD, 6 decimals).
 * Everything here uses BigInt. Never convert an amount to Number.
 */

export type BaseUnits = string & { readonly __brand: 'BaseUnits' };
/** Signed base units (e.g. `difference = verified - expected`), "-100000". */
export type SignedBaseUnits = string & { readonly __brand: 'SignedBaseUnits' };

export const DEMOUSD_DECIMALS = 6;
export const DEMOUSD_SYMBOL = 'DEMOUSD';

export const BASE_UNITS_RE = /^(0|[1-9][0-9]*)$/;
export const POSITIVE_BASE_UNITS_RE = /^[1-9][0-9]*$/;
export const SIGNED_BASE_UNITS_RE = /^(0|-?[1-9][0-9]*)$/;
const DECIMAL_RE = /^(-)?([0-9]+)(?:\.([0-9]*))?$/;

export function isBaseUnits(v: unknown): v is BaseUnits {
  return typeof v === 'string' && BASE_UNITS_RE.test(v);
}

/** Brand a non-negative integer (bigint or canonical decimal string) as BaseUnits. Throws otherwise. */
export function toBaseUnits(v: bigint | string): BaseUnits {
  if (typeof v === 'bigint') {
    if (v < 0n) throw new RangeError(`BaseUnits cannot be negative: ${v}`);
    return v.toString() as BaseUnits;
  }
  if (!BASE_UNITS_RE.test(v)) throw new RangeError(`Not a canonical base-units string: ${JSON.stringify(v)}`);
  return v as BaseUnits;
}

export function toSignedBaseUnits(v: bigint): SignedBaseUnits {
  return v.toString() as SignedBaseUnits;
}

/** Parse a base-units string (or signed string) to bigint. */
export function baseUnitsToBigInt(v: BaseUnits | SignedBaseUnits | string): bigint {
  if (!SIGNED_BASE_UNITS_RE.test(v)) throw new RangeError(`Not an integer string: ${JSON.stringify(v)}`);
  return BigInt(v);
}

/**
 * Human decimal string -> base units bigint. `parseUnits("10.5", 6) === 10500000n`.
 * Rejects more fractional digits than `decimals` (no silent rounding), exponents, and empty input.
 */
export function parseUnits(value: string, decimals: number = DEMOUSD_DECIMALS): bigint {
  assertDecimals(decimals);
  const trimmed = value.trim();
  const m = DECIMAL_RE.exec(trimmed);
  if (!m) throw new RangeError(`Invalid decimal amount: ${JSON.stringify(value)}`);
  const [, neg, whole = '0', frac = ''] = m;
  if (frac.length > decimals) {
    throw new RangeError(`Too many decimal places (max ${decimals}): ${JSON.stringify(value)}`);
  }
  const units = BigInt(whole) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, '0') || '0');
  return neg ? -units : units;
}

/** Human decimal string -> BaseUnits (non-negative). */
export function parseBaseUnits(value: string, decimals: number = DEMOUSD_DECIMALS): BaseUnits {
  return toBaseUnits(parseUnits(value, decimals));
}

export interface FormatUnitsOptions {
  /** Minimum fractional digits to keep (pads with zeros). Default 0. */
  minFractionDigits?: number;
  /** Prefix positive values with "+" (for differences). Default false. */
  signed?: boolean;
}

/**
 * Base units -> decimal string without rounding. `formatUnits(10000000n, 6) === "10"`,
 * `formatUnits("9900000", 6, { minFractionDigits: 2 }) === "9.90"`.
 */
export function formatUnits(
  value: bigint | BaseUnits | SignedBaseUnits | string,
  decimals: number = DEMOUSD_DECIMALS,
  opts: FormatUnitsOptions = {},
): string {
  assertDecimals(decimals);
  const v = typeof value === 'bigint' ? value : baseUnitsToBigInt(value);
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const base = 10n ** BigInt(decimals);
  const whole = (abs / base).toString();
  let frac = decimals === 0 ? '' : (abs % base).toString().padStart(decimals, '0').replace(/0+$/, '');
  const min = Math.min(opts.minFractionDigits ?? 0, decimals);
  if (frac.length < min) frac = frac.padEnd(min, '0');
  const sign = neg ? '-' : opts.signed && abs !== 0n ? '+' : '';
  return `${sign}${whole}${frac ? `.${frac}` : ''}`;
}

/** UI formatting: "10.00 DEMOUSD" (at least 2 fractional digits, never rounded). */
export function formatDemoUsd(value: bigint | BaseUnits | SignedBaseUnits | string, opts: FormatUnitsOptions = {}): string {
  return `${formatUnits(value, DEMOUSD_DECIMALS, { minFractionDigits: 2, ...opts })} ${DEMOUSD_SYMBOL}`;
}

/** Exact comparison of two base-unit amounts: -1, 0 or 1. */
export function compareBaseUnits(a: BaseUnits | string, b: BaseUnits | string): -1 | 0 | 1 {
  const x = baseUnitsToBigInt(a);
  const y = baseUnitsToBigInt(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

function assertDecimals(decimals: number): void {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) {
    throw new RangeError(`Invalid decimals: ${decimals}`);
  }
}
