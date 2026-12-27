// Which database the tests run on: node:sqlite in memory, or D1 inside workerd with AEON_ENGINE=d1.
import { readFileSync, readdirSync } from 'node:fs';
import { after } from 'node:test';
import { openD1Store } from '../src/store/d1.mjs';
import { openSqliteStore } from '../src/store/sqlite.mjs';

const MOST_DATABASES = 80; // In one test file. Each AEON gets a database nobody has used.
const MIGRATIONS = new URL('../migrations/', import.meta.url);

// Statements end at a line break, so the semicolons inside a trigger do not split it.
const statementsIn = (name) => readFileSync(new URL(name, MIGRATIONS), 'utf8').replace(/^--.*$/gm, '').split(/;\r?\n/)
  .map((statement) => statement.trim()).filter(Boolean);

export const migrationFiles = () => readdirSync(MIGRATIONS).sort().map((name) => ({ name, statements: statementsIn(name) }));
export const migrationStatements = () => migrationFiles().flatMap(({ statements }) => statements);

async function startD1() {
  const { Miniflare, convertV4MiniflareOptions } = await import('miniflare');
  const runtime = new Miniflare(convertV4MiniflareOptions({
    modules: true, script: 'export default { fetch: () => new Response(null, { status: 204 }) };', compatibilityDate: '2026-12-17',
    d1Databases: Object.fromEntries(Array.from({ length: MOST_DATABASES }, (_, index) => [`DB${index}`, `aeon-${index}`])),
  }));
  after(() => runtime.dispose());
  const databases = await runtime.getBindings();
  const statements = migrationStatements();
  let used = 0;

  return () => {
    const db = databases[`DB${used}`];
    used += 1;
    if (!db) throw new Error('This test file opens more databases than engine.mjs provides.');
    const store = openD1Store(db);
    let ready;
    const whenReady = (call) => async (...args) => {
      ready ??= db.batch(statements.map((statement) => db.prepare(statement)));
      await ready;
      return call(...args);
    };
    const wrapped = Object.fromEntries(Object.entries(store).map(([name, call]) => [name, whenReady(call)]));
    return { ...wrapped, close: store.close, inSpace: store.inSpace };
  };
}

export const openStore = process.env.AEON_ENGINE === 'd1' ? await startD1() : () => openSqliteStore(':memory:');
