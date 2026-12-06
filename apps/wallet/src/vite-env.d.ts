/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  readonly VITE_CHAIN?: 'local' | 'baseSepolia';
  readonly VITE_CHAIN_ID?: string;
  readonly VITE_SIM_STATE?: string;
  readonly VITE_RPC_URL?: string;
  readonly VITE_BUNDLER_URL?: string;
  readonly VITE_DEMOUSD_ADDRESS?: string;
  readonly VITE_ENTRYPOINT_ADDRESS?: string;
  readonly VITE_SIMPLE_ACCOUNT_FACTORY?: string;
  readonly VITE_PAYMASTER_ADDRESS?: string;
  readonly VITE_TEST_SIGNER_PK?: string;
}

/** Injected by vite.config.ts (sim/.state/sim.json contents or null). */
declare const __UBAY_SIM_STATE__: unknown;
