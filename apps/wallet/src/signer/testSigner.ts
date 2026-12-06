/**
 * Throwaway TEST signer. TESTNET ONLY.
 *
 * - Generated in the browser with viem's generatePrivateKey() on first run, or taken from
 *   VITE_TEST_SIGNER_PK (sim / e2e / recorded demo).
 * - Stored in localStorage under a key that says what it is.
 * - The private key never leaves this module: callers get a viem LocalAccount, never the hex.
 *   It is never sent to the API or any other server.
 */
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import type { Hex } from 'viem';

export const TEST_SIGNER_STORAGE_KEY = 'ubay.TESTNET_ONLY.throwawaySignerKey.v1';
const PK_RE = /^0x[0-9a-fA-F]{64}$/;

function envKey(): Hex | null {
  const v = import.meta.env.VITE_TEST_SIGNER_PK;
  return v && PK_RE.test(v) ? (v as Hex) : null;
}

function readStored(): Hex | null {
  try {
    const v = localStorage.getItem(TEST_SIGNER_STORAGE_KEY);
    return v && PK_RE.test(v) ? (v as Hex) : null;
  } catch {
    return null;
  }
}

function store(pk: Hex): void {
  try {
    localStorage.setItem(TEST_SIGNER_STORAGE_KEY, pk);
  } catch {
    /* private mode: key lives for this session only */
  }
}

let memoryKey: Hex | null = null;

function loadOrCreateKey(): { pk: Hex; source: 'env' | 'browser' } {
  const fromEnv = envKey();
  if (fromEnv) return { pk: fromEnv, source: 'env' };
  const stored = readStored() ?? memoryKey;
  if (stored) return { pk: stored, source: 'browser' };
  const pk = generatePrivateKey();
  memoryKey = pk;
  store(pk);
  return { pk, source: 'browser' };
}

export interface TestSigner {
  account: PrivateKeyAccount;
  /** Where the key came from. 'env' = fixed demo key from VITE_TEST_SIGNER_PK. */
  source: 'env' | 'browser';
}

export function getTestSigner(): TestSigner {
  const { pk, source } = loadOrCreateKey();
  return { account: privateKeyToAccount(pk), source };
}

/** Deletes the stored key and creates a fresh one (new smart account, 0 DEMOUSD). */
export function resetTestSigner(): TestSigner {
  try {
    localStorage.removeItem(TEST_SIGNER_STORAGE_KEY);
  } catch {
    /* ignore */
  }
  memoryKey = null;
  return getTestSigner();
}

/** For the settings screen "show test key" disclosure only. Displayed locally, never transmitted. */
export function revealTestSignerKeyForDisplay(): Hex {
  return loadOrCreateKey().pk;
}
