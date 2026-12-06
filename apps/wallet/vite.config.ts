/// <reference types="vitest/config" />
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Loads the local simulator state (addresses of DEMOUSD, EntryPoint, factory, paymaster)
 * at build/dev time. VITE_SIM_STATE may be inline JSON or a path (relative to this app).
 * When VITE_CHAIN=local and nothing is set, falls back to ../../sim/.state/sim.json if present.
 * Returns null if nothing is available -> the app shows clearly labelled mock values.
 */
function loadSimState(env: Record<string, string>): unknown {
  const raw = env.VITE_SIM_STATE?.trim();
  try {
    if (raw && raw.startsWith('{')) return JSON.parse(raw);
    const chain = env.VITE_CHAIN ?? 'local';
    const path = raw
      ? resolve(__dirname, raw)
      : chain === 'local'
        ? resolve(__dirname, '../../sim/.state/sim.json')
        : null;
    if (path && existsSync(path)) return JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    console.warn('[ubay-wallet] could not load VITE_SIM_STATE:', err);
  }
  return null;
}

/** Keep only public, non-secret fields (never ship testKeys or anything key-like into the bundle). */
function publicSimState(state: unknown): unknown {
  if (!state || typeof state !== 'object') return null;
  const s = state as Record<string, unknown>;
  return {
    chainId: s.chainId,
    rpcUrl: s.rpcUrl,
    bundlerUrl: s.bundlerUrl,
    entryPointVersion: s.entryPointVersion,
    addresses: s.addresses,
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, __dirname, 'VITE_');
  // One knob for the API location: VITE_API_URL wins (e.g. the user's own backend); otherwise
  // http://localhost:${API_PORT} (default 8787). `pnpm demo` uses API_PORT=8788.
  const all = loadEnv(mode, __dirname, '');
  if (!all.VITE_API_URL && mode !== 'test') {
    process.env.VITE_API_URL = `http://localhost:${all.API_PORT || 8787}`;
  }
  return {
    plugins: [react()],
    define: {
      __UBAY_SIM_STATE__: JSON.stringify(mode === 'test' ? null : publicSimState(loadSimState(env))),
    },
    server: { port: 5173, strictPort: true },
    preview: { port: 5173, strictPort: true },
    test: {
      environment: 'jsdom',
      globals: true,
      setupFiles: ['./src/test/setup.ts'],
      css: false,
    },
  };
});
