// Opens the local data folder. Shared by the server and the command-line scripts.
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAeon } from '../src/core/aeon.mjs';
import { openSqliteStore } from '../src/store/sqlite.mjs';

export function openLocalAeon() {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const directory = path.resolve(root, process.env.AEON_DATA || '.local');
  mkdirSync(directory, { recursive: true });
  const store = openSqliteStore(path.join(directory, 'aeon.sqlite'));
  return { ctx: createAeon({ store }), close: () => store.close() };
}
