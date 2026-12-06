import { buildApp } from './app.js';
import { configFromEnv } from './config.js';

const cfg = configFromEnv();
const { app, store, seeded } = await buildApp(cfg);
const modeText = cfg.chain
  ? `CHAIN mode (anvil ${cfg.chain.rpcUrl}, Alto ${cfg.chain.bundlerUrl}, poll ${cfg.chain.pollMs} ms)`
  : `timer mode (block every ${cfg.blockMs} ms)`;
await app.listen({ host: cfg.host, port: cfg.port });
console.log(
  `[mock-api] TESTNET DEMO MOCK listening on http://${cfg.host}:${cfg.port} ` +
    `(${modeText}, chain ${store.chain.id}, ${store.chain.confirmations} confirmations, scenario "${store.defaultScenario}", ` +
    `merchant key "${cfg.merchantApiKey}")`,
);
if (seeded.length) {
  console.log(`[mock-api] seeded ${seeded.length} demo invoices for "${cfg.merchantName}" (MOCK_SEED=${cfg.seed}); open ones can be paid from the wallet:`);
  for (const s of seeded) if (s.checkoutUrl) console.log(`[mock-api]   ${s.item}: ${s.checkoutUrl}`);
}

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    void app.close().then(() => process.exit(0));
  });
}
