#!/usr/bin/env node
/**
 * pnpm demo       — local chain demo: anvil + Alto (sim), mock API in chain mode, wallet, merchant.
 * pnpm demo:mock  — timer-mode mock API (no chain), wallet, merchant.
 *
 * TESTNET / LOCAL ONLY. DEMOUSD is fictional. The demo buyer key is a throwaway TEST key generated on
 * first run and stored in sim/.state/ (git-ignored). Never use it anywhere real.
 *
 * Env: API_PORT (default 8788; 8787 is often taken by another local service), DEMO_QUIET=1 (hide child logs),
 * MOCK_SEED (demo:mock only; default "demo" = a week of seeded Demo Shop history, "none" = start empty).
 * Chain mode never seeds: its invoices must be real on-chain.
 * Ctrl+C stops everything this script started (including the sim, if this script started it).
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { concat, getAddress, keccak256, slice } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const STATE_DIR = resolve(ROOT, 'sim/.state');
const SIM_STATE = resolve(STATE_DIR, 'sim.json');
const MOCK = process.argv.includes('--mock');
const API_PORT = Number(process.env.API_PORT || 8788);
const WALLET_PORT = 5173;
const MERCHANT_PORT = 5174;
const FACTORY = '0x13E9ed32155810FDbd067D4522C492D6f68E5944';
const QUIET = process.env.DEMO_QUIET === '1';

const children = [];
let startedSim = false;
let shuttingDown = false;

const log = (msg) => console.log(`[demo] ${msg}`);

function portInUse(port, host = '127.0.0.1') {
  return new Promise((res) => {
    const s = createConnection({ port, host });
    s.once('connect', () => { s.destroy(); res(true); });
    s.once('error', () => res(false));
    s.setTimeout(500, () => { s.destroy(); res(false); });
  });
}

async function waitFor(what, fn, timeoutMs = 90_000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try { if (await fn()) return; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`timed out waiting for ${what}`);
}

async function rpc(url, method, params = []) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(2000),
  });
  return (await res.json()).result;
}

function pnpm(args, opts = {}) {
  const r = spawnSync('pnpm', args, { cwd: ROOT, encoding: 'utf8', ...opts });
  if (r.status !== 0) {
    process.stderr.write(r.stdout ?? '');
    process.stderr.write(r.stderr ?? '');
    throw new Error(`pnpm ${args.join(' ')} failed (exit ${r.status})`);
  }
  return r.stdout;
}

/** Long-running child in its own process group, so Ctrl+C can stop it and all its descendants. */
function start(name, args, env) {
  const child = spawn('pnpm', args, {
    cwd: ROOT,
    env: { ...process.env, ...env },
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const prefix = (chunk) =>
    chunk.toString().split('\n').filter(Boolean).map((l) => `  [${name}] ${l}\n`).join('');
  child.stdout.on('data', (c) => { if (!QUIET) process.stdout.write(prefix(c)); });
  child.stderr.on('data', (c) => process.stderr.write(prefix(c)));
  child.on('exit', (code, signal) => {
    if (!shuttingDown) {
      console.error(`[demo] ${name} exited (${signal ?? code}); stopping everything.`);
      void shutdown(1);
    }
  });
  children.push({ name, child });
  return child;
}

async function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  log('stopping…');
  for (const { name, child } of children.reverse()) {
    if (child.exitCode !== null || child.signalCode !== null) continue;
    try { process.kill(-child.pid, 'SIGTERM'); } catch { /* already gone */ }
    const done = await Promise.race([
      new Promise((r) => child.once('exit', () => r(true))),
      new Promise((r) => setTimeout(() => r(false), 5000)),
    ]);
    if (!done) { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* gone */ } }
    log(`stopped ${name}`);
  }
  if (startedSim) {
    try { pnpm(['--filter', '@ubay/sim', 'sim:down']); log('stopped sim (anvil + Alto)'); } catch (e) { console.error(e.message); }
  }
  process.exit(code);
}

function loadOrCreateKey(file) {
  mkdirSync(STATE_DIR, { recursive: true });
  if (existsSync(file)) {
    const j = JSON.parse(readFileSync(file, 'utf8'));
    if (/^0x[0-9a-fA-F]{64}$/.test(j.ownerPk ?? '')) return j;
  }
  const j = {
    _warning: 'TEST ONLY throwaway demo buyer key for the local simulator / mock. Never use with real funds.',
    ownerPk: `0x${randomBytes(32).toString('hex')}`,
  };
  writeFileSync(file, `${JSON.stringify(j, null, 2)}\n`, { mode: 0o600 });
  log(`generated a new TEST demo buyer key -> ${file}`);
  return j;
}

async function ensureSim() {
  const rpcUrl = 'http://127.0.0.1:8545';
  const running = existsSync(SIM_STATE) && JSON.parse(readFileSync(SIM_STATE, 'utf8')).running;
  const chainId = await rpc(rpcUrl, 'eth_chainId').catch(() => null);
  if (running && chainId === '0x7a69') {
    log('sim already running (anvil :8545, Alto :4337); reusing it');
    return;
  }
  if (await portInUse(8545) || await portInUse(4337)) {
    throw new Error('ports 8545/4337 are in use by something that is not a running Ubay sim. Run `pnpm sim:down` or free them.');
  }
  log('starting sim (anvil + contracts + Alto, ~10 s)…');
  startedSim = true;
  pnpm(['--filter', '@ubay/sim', 'sim:up'], { stdio: QUIET ? 'pipe' : 'inherit' });
}

/** Seeds 100 DEMOUSD once per sim start (fresh anvil = empty chain). Returns the buyer's smart account. */
function ensureBuyerFunded(buyerFile) {
  const buyer = loadOrCreateKey(buyerFile);
  const sim = JSON.parse(readFileSync(SIM_STATE, 'utf8'));
  if (buyer.seededForSimStartedAt === sim.startedAt && buyer.account) {
    log(`demo buyer already funded on this sim run: ${buyer.account}`);
    return buyer;
  }
  const out = pnpm(['--silent', '--filter', '@ubay/sim', 'seed-buyer', '--owner-pk', buyer.ownerPk]);
  const json = JSON.parse(out.slice(out.indexOf('{')));
  const next = { ...buyer, owner: json.owner, account: json.account, seededForSimStartedAt: sim.startedAt, mintTx: json.mintTx };
  writeFileSync(buyerFile, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  log(`seeded demo buyer ${json.account} with ${json.demoUSD} DEMOUSD (mint tx ${json.mintTx})`);
  return next;
}

async function main() {
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => void shutdown(0));

  for (const [name, port] of [['API', API_PORT], ['wallet', WALLET_PORT], ['merchant', MERCHANT_PORT]]) {
    if (await portInUse(port)) {
      throw new Error(`${name} port ${port} is already in use.${name === 'API' ? ' Set API_PORT=<free port>.' : ''}`);
    }
  }

  let buyer;
  let walletEnv;
  let apiEnv;
  if (MOCK) {
    // Timer mode: no chain. A separate key from chain mode, so a browser's cached chain address never
    // collides. The wallet is forced offline and shows its labelled placeholder ("mock") address,
    // which is keccak(factory ++ owner)[12:] (apps/wallet mockAccountAddress).
    const file = resolve(STATE_DIR, 'demo-buyer-mock.json');
    buyer = loadOrCreateKey(file);
    buyer.owner = privateKeyToAccount(buyer.ownerPk).address;
    buyer.account = getAddress(slice(keccak256(concat([FACTORY, buyer.owner])), 12));
    writeFileSync(file, `${JSON.stringify(buyer, null, 2)}\n`, { mode: 0o600 });
    // Seeded history for the dashboard; the open seeded invoices are issued to this buyer so the wallet can pay them.
    apiEnv = { MOCK_SEED: process.env.MOCK_SEED ?? 'demo', MOCK_SEED_BUYER: buyer.account };
    walletEnv = { VITE_SIM_STATE: '{}', VITE_RPC_URL: 'http://127.0.0.1:1', VITE_BUNDLER_URL: 'http://127.0.0.1:1' };
  } else {
    await ensureSim();
    buyer = ensureBuyerFunded(resolve(STATE_DIR, 'demo-buyer.json'));
    if (process.env.MOCK_SEED && process.env.MOCK_SEED !== 'none') log('ignoring MOCK_SEED: chain mode never seeds (invoices must be real on-chain)');
    apiEnv = { MOCK_CHAIN: 'sim', MOCK_SEED: '' };
    walletEnv = {};
  }

  const common = { API_PORT: String(API_PORT) };
  log(`starting mock API (${MOCK ? 'timer' : 'chain'} mode) on :${API_PORT}…`);
  start('api', ['--filter', '@ubay/mock-api', 'start'], { ...common, ...apiEnv });
  await waitFor('mock API', async () => (await fetch(`http://127.0.0.1:${API_PORT}/health/live`)).ok);
  let seedText = '';
  if (MOCK) {
    try {
      const st = await (await fetch(`http://127.0.0.1:${API_PORT}/__mock/state`)).json();
      const open = st.invoices.filter((i) => i.state === 'AWAITING_PAYMENT');
      if (st.invoices.length) {
        seedText = `\n    Seeded history    ${st.invoices.length} Demo Shop invoices from the last 7 days (MOCK_SEED=none starts empty)\n`
          + open.map((i) => `    Pay a seeded order ${i.description}: http://localhost:${WALLET_PORT}/pay/${i.id}#${i.checkoutToken}\n`).join('');
      }
    } catch { /* state is optional */ }
  }

  log('starting wallet (:5173) and merchant (:5174)…');
  start('wallet', ['--filter', '@ubay/wallet', 'dev'], { ...common, ...walletEnv, VITE_TEST_SIGNER_PK: buyer.ownerPk });
  start('merchant', ['--filter', '@ubay/merchant', 'dev'], { ...common, VITE_DEMO_BUYER_ADDRESS: buyer.account });
  await waitFor('wallet', async () => (await fetch(`http://localhost:${WALLET_PORT}/`)).ok);
  await waitFor('merchant', async () => (await fetch(`http://localhost:${MERCHANT_PORT}/`)).ok);

  console.log(`
  Ubay Wallet demo is running (${MOCK ? 'MOCK timer mode, no chain' : 'local chain: anvil 31337 + Alto'}). TESTNET ONLY: DEMOUSD is fictional.

    Shop / checkout   http://localhost:${MERCHANT_PORT}/shop
    Merchant dashboard http://localhost:${MERCHANT_PORT}/merchant
    Wallet            http://localhost:${WALLET_PORT}/
    API (mock)        http://127.0.0.1:${API_PORT}   (merchant key "demo_merchant_key")
${MOCK ? '' : '    anvil / Alto      http://127.0.0.1:8545 / http://127.0.0.1:4337\n'}
    Demo buyer account ${buyer.account}${MOCK ? ' (placeholder, mock mode)' : ' (100 DEMOUSD, 0 ETH)'}
${seedText}
  Try it: Shop -> "Use demo buyer" -> "Pay with Ubay Wallet" -> "Open in Ubay Wallet"
          -> Sign & Pay -> watch Confirming x/2 -> Paid; then check the Merchant dashboard.
${MOCK ? '  Demo controls (bottom right of the shop) pick a scenario: underpaid, second_payment, sponsor_denied, …\n' : ''}
  Ctrl+C stops everything this script started.
`);
}

main().catch((e) => {
  console.error(`[demo] ${e instanceof Error ? e.message : e}`);
  void shutdown(1);
});
