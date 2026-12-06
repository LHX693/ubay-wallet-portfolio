#!/usr/bin/env node
/**
 * pnpm e2e — runs the Playwright suite against real local servers:
 *   1. `node scripts/demo.mjs`        (chain demo)  -> project "chain"
 *   2. `node scripts/demo.mjs --mock` (timer mock)  -> project "mock"
 * Each demo is stopped (SIGINT -> its own clean shutdown, incl. sim:down if it started the sim)
 * before the next starts. `--project chain|mock` runs only one. Extra args go to `playwright test`.
 * API_PORT defaults to 8788 (as in the demo).
 */
import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const args = process.argv.slice(2);
const pi = args.indexOf('--project');
const only = pi >= 0 ? args.splice(pi, 2)[1] : null;
const projects = only ? [only] : ['chain', 'mock'];

function startDemo(mock) {
  return new Promise((res, rej) => {
    const child = spawn('node', ['scripts/demo.mjs', ...(mock ? ['--mock'] : [])], {
      cwd: ROOT,
      env: { ...process.env, DEMO_QUIET: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    const onData = (c) => {
      out += c.toString();
      process.stdout.write(c);
      if (out.includes('Ctrl+C stops everything')) res(child);
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', (c) => process.stderr.write(c));
    child.on('exit', (code) => rej(new Error(`demo exited early (${code})`)));
  });
}

function stopDemo(child) {
  return new Promise((res) => {
    if (child.exitCode !== null) return res();
    child.removeAllListeners('exit');
    child.once('exit', () => res());
    child.kill('SIGINT');
    setTimeout(() => { child.kill('SIGKILL'); res(); }, 30_000).unref();
  });
}

function playwright(project) {
  return new Promise((res) => {
    const p = spawn('pnpm', ['exec', 'playwright', 'test', '--project', project, ...args], {
      cwd: HERE,
      stdio: 'inherit',
      env: { ...process.env, PLAYWRIGHT_JSON_OUTPUT_NAME: `reports/results-${project}.json` },
    });
    p.on('exit', (code) => res(code ?? 1));
  });
}

let failed = 0;
let demo = null;
const cleanup = async () => { if (demo) await stopDemo(demo); process.exit(130); };
process.on('SIGINT', cleanup);
process.on('SIGTERM', cleanup);

for (const project of projects) {
  console.log(`\n=== e2e: starting ${project === 'mock' ? 'pnpm demo:mock' : 'pnpm demo'} ===`);
  demo = await startDemo(project === 'mock');
  const code = await playwright(project);
  if (code !== 0) failed++;
  console.log(`=== e2e: project ${project} ${code === 0 ? 'passed' : 'FAILED'}; stopping demo ===`);
  await stopDemo(demo);
  demo = null;
}
process.exit(failed ? 1 : 0);
