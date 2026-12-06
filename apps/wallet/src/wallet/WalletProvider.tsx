import { tr, useLocale } from '../lib/i18n';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Address } from 'viem';
import { config as defaultConfig, type WalletConfig } from '../config/chain';
import { getTestSigner, resetTestSigner, type TestSigner } from '../signer/testSigner';
import { loadBuyerAccount, type BuyerAccount } from '../account/smartAccount';

export interface WalletState {
  config: WalletConfig;
  signer: TestSigner;
  buyer: BuyerAccount | null;
  error: string | null;
  /** Generates a new throwaway signer (→ new smart account with 0 DEMOUSD). */
  reset: () => void;
}

const Ctx = createContext<WalletState | null>(null);
const RETRY_MS = 5_000;

export function WalletProvider({
  children,
  config = defaultConfig,
  loadAccount = loadBuyerAccount,
}: {
  children: ReactNode;
  config?: WalletConfig;
  loadAccount?: typeof loadBuyerAccount;
}) {
  useLocale();
  const [signer, setSigner] = useState<TestSigner>(() => getTestSigner());
  const [buyer, setBuyer] = useState<BuyerAccount | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setBuyer(null);
    const load = () =>
      loadAccount(config, signer.account)
        .then((b) => {
          if (!alive) return;
          setBuyer(b);
          setError(null);
          // Chain not reachable yet (e.g. the wallet started before `pnpm sim:up`): keep the labelled
          // cache/mock address for now and retry until the real counterfactual address can be read.
          if (b.addressSource !== 'chain') timer = setTimeout(load, RETRY_MS);
        })
        .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)));
    void load();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [config, signer, loadAccount]);

  const reset = useCallback(() => setSigner(resetTestSigner()), []);
  const value = useMemo(() => ({ config, signer, buyer, error, reset }), [config, signer, buyer, error, reset]);
  return <Ctx.Provider value={value}>{tr(children)}</Ctx.Provider>;
}

export function useWallet(): WalletState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useWallet outside WalletProvider');
  return v;
}

export type { Address };
