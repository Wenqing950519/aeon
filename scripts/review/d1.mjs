// The database of the online version for an experiment: the engine that test:cloud uses, in the same folder. Where that one
// may not write its files, as in a copy of the project below the temporary folder of a packaged Windows app, node:sqlite
// stands in for it. It runs the same SQL, but it does not count rows the way D1 bills them, so every result names its engine.
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as wait } from 'node:timers/promises';

const REAL = 'D1（本機的 workerd）';
const STAND_IN = 'node:sqlite 代替（這個資料夾裡開不了 workerd，讀寫列數沒有量）';

// seen(meta): told what every statement read and wrote. away: milliseconds that a question and its answer are on their way,
// because the program and the database need not be in the same place online. took(milliseconds): told how long that was in
// the end for each trip, because a computer with a lot to do wakes up later than it was asked to.
function watched(db, { seen, away, took }) {
  async function trip(ask) {
    const started = performance.now();
    if (away) await wait(away);
    const answer = await ask();
    took(performance.now() - started);
    return answer;
  }
  return {
    prepare(sql) {
      const watch = (statement) => ({
        statement,
        bind: (...params) => watch(statement.bind(...params)),
        async all() {
          const answer = await trip(() => statement.all());
          seen(answer.meta);
          return answer;
        },
      });
      return watch(db.prepare(sql));
    },
    async batch(list) {
      const answers = await trip(() => db.batch(list.map(({ statement }) => statement)));
      for (const { meta } of answers) seen(meta);
      return answers;
    },
  };
}

function openStandIn() {
  const db = new DatabaseSync(':memory:');
  const run = ({ sql, params }) => ({ results: db.prepare(sql).all(...params).map((row) => ({ ...row })), meta: {} });
  const prepare = (sql, params = []) => ({ sql, params, bind: (...given) => prepare(sql, given), all: async () => run({ sql, params }) });
  return {
    prepare: (sql) => prepare(sql),
    async batch(list) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const answers = list.map(run);
        db.exec('COMMIT');
        return answers;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

async function startReal(names) {
  await import('../../test/use-d1.mjs'); // Names the folder where workerd may write.
  const { Miniflare, convertV4MiniflareOptions } = await import('miniflare');
  const runtime = new Miniflare(convertV4MiniflareOptions({
    modules: true, script: 'export default { fetch: () => new Response(null, { status: 204 }) };', compatibilityDate: '2026-12-17',
    d1Databases: Object.fromEntries(names.map((name) => [name, name])),
  }));
  try {
    return { engine: REAL, counts: true, databases: await runtime.getBindings(), stop: () => runtime.dispose() };
  } catch (error) {
    await runtime.dispose().catch(() => null);
    throw error;
  }
}

export async function openOnlineDatabases(names, { seen = () => {}, took = () => {}, away = 0 } = {}) {
  const { databases, ...rest } = await startReal(names).catch((error) => {
    console.error(`${STAND_IN}\n${error.message.split('\n')[0]}`);
    return { engine: STAND_IN, counts: false, databases: Object.fromEntries(names.map((name) => [name, openStandIn()])), stop: async () => {} };
  });
  return { ...rest, databases: Object.fromEntries(names.map((name) => [name, watched(databases[name], { seen, took, away })])) };
}
