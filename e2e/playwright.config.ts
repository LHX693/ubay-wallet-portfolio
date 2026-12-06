import { defineConfig, devices } from '@playwright/test';

/**
 * Two projects, each needing its own running demo (run.mjs starts/stops them in turn):
 *  - chain: `pnpm demo`      (anvil + Alto + mock API in chain mode)  -> E2E-1, E2E-2
 *  - mock:  `pnpm demo:mock` (timer-mode mock API, no chain)          -> E2E-3
 * Tests are serial: they share one API, one chain and one demo buyer.
 */
export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 180_000,
  expect: { timeout: 30_000 },
  reporter: [['list'], ['json', { outputFile: process.env.PLAYWRIGHT_JSON_OUTPUT_NAME ?? 'reports/results.json' }]],
  use: {
    ...devices['Desktop Chrome'],
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'chain', testMatch: /chain\.spec\.ts/ },
    { name: 'mock', testMatch: /mock\.spec\.ts/ },
  ],
});
