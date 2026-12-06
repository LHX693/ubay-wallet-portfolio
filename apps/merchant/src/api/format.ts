// UI-only formatting helpers. Amount math is delegated to @ubay/shared (BigInt, never Number).
import { baseUnitsToBigInt, formatUnits } from '@ubay/shared';

export type DiffTone = 'zero' | 'under' | 'over';

/** UI amount: at least 2 fraction digits, never rounded. "10000000" -> "10.00". */
export function formatAmount(value: string | bigint, decimals = 6): string {
  return formatUnits(value, decimals, { minFractionDigits: 2 });
}

/**
 * Signed difference (verified - expected). `text` is ASCII ("-0.10", "+0.10", "0.00");
 * `display` uses the typographic minus U+2212 per PRODUCT_DESIGN.md ("−0.10").
 */
export function formatSignedDifference(diff: string | bigint, decimals = 6): { text: string; display: string; tone: DiffTone } {
  const d = typeof diff === 'bigint' ? diff : baseUnitsToBigInt(diff);
  const text = formatUnits(d, decimals, { minFractionDigits: 2, signed: true });
  return { text, display: text.replace(/^-/, '\u2212'), tone: d === 0n ? 'zero' : d < 0n ? 'under' : 'over' };
}

export function shortHex(value: string, head = 6, tail = 4): string {
  if (value.length <= head + tail + 1) return value;
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}

export function formatTimestamp(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

export function formatCountdown(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function chainName(chainId: number): string {
  return chainId === 84532 ? 'Base Sepolia' : chainId === 31337 ? 'Local Anvil' : `Chain ${chainId}`;
}
