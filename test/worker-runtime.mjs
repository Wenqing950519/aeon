// The Worker as wrangler would upload it, running in workerd: same bundle, same settings, same files.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { unstable_getMiniflareWorkerOptions as readWorkerOptions } from 'wrangler';
import { migrationStatements } from './engine.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const TYPES = { '.js': 'ESModule', '.md': 'Text', '.py': 'Text' };

function bundle() {
  const directory = mkdtempSync(path.join(tmpdir(), 'aeon-bundle-'));
  try {
    const { status, stdout, stderr } = spawnSync(process.execPath, [path.join(root, 'node_modules/wrangler/bin/wrangler.js'), 'deploy', '--dry-run', '--outdir', directory], { cwd: root, encoding: 'utf8' });
    if (status !== 0) throw new Error(stdout + stderr);
    const names = readdirSync(directory).filter((name) => name !== 'README.md' && path.extname(name) in TYPES);
    // The entry comes first.
    return names.sort((left, right) => (right === 'worker.js') - (left === 'worker.js'))
      .map((name) => ({ type: TYPES[path.extname(name)], path: path.join(root, name), contents: readFileSync(path.join(directory, name), 'utf8') }));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

const modules = bundle();
const { workerOptions } = readWorkerOptions(path.join(root, 'wrangler.jsonc'));
// The runtime would send the exact address of a route around public/, unlike a custom domain.
delete workerOptions.zone;
delete workerOptions.routeHostname;

export async function startWorker(bindings) {
  const runtime = new Miniflare(convertV4MiniflareOptions({ ...workerOptions, rootPath: root, modules, modulesRoot: root, bindings }));
  const { DB } = await runtime.getBindings();
  await DB.batch(migrationStatements().map((statement) => DB.prepare(statement)));
  return {
    DB, fetch: (url, options) => runtime.dispatchFetch(url, { redirect: 'manual', ...options }),
    scheduled: async () => (await runtime.getWorker()).scheduled({ cron: '*/5 * * * *' }),
    stop: () => runtime.dispose(),
  };
}
