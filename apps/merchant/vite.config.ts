/// <reference types="vitest/config" />
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  // One knob for the API location: VITE_API_URL wins (e.g. the user's own backend); otherwise
  // http://localhost:${API_PORT} (default 8787). `pnpm demo` uses API_PORT=8788.
  const env = loadEnv(mode, __dirname, '');
  if (!env.VITE_API_URL && mode !== 'test') {
    process.env.VITE_API_URL = `http://localhost:${env.API_PORT || process.env.API_PORT || 8787}`;
  }
  return {
    plugins: [react()],
    server: { port: 5174, strictPort: true },
    preview: { port: 5174, strictPort: true },
    test: {
      environment: 'jsdom',
      globals: true,
      setupFiles: ['./src/test/setup.ts'],
      css: false,
    },
  };
});
