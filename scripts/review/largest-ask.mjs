// One question to an AEON, in a program of its own, so that the memory it takes can be limited and seen. The answer is
// taken in like a browser far away would: part by part, and nothing of it is kept.
//   node --max-old-space-size=128 scripts/review/largest-ask.mjs <data file> <path under /api>
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [, , file, wanted] = process.argv;
// The AEON of the folder this is started in, which may be an earlier one.
const load = (module) => import(pathToFileURL(path.resolve(module)).href);
const [{ createAeon }, { createHandler }, { openSqliteStore }] = await Promise.all(['src/core/aeon.mjs', 'src/http/handler.mjs', 'src/store/sqlite.mjs'].map(load));

const store = openSqliteStore(file);
const handle = createHandler({ ctx: createAeon({ store }), isAdmin: () => true });
const taken = () => {
  const { heapUsed, external } = process.memoryUsage();
  return heapUsed + external;
};
const hash = createHash('sha256');
let [bytes, most] = [0, taken()];
const started = performance.now();
const used = process.cpuUsage();
const response = await handle(new Request(`http://127.0.0.1:8800/api${wanted}`));
for await (const part of response.body) {
  bytes += part.byteLength;
  hash.update(part);
  most = Math.max(most, taken());
}
const { user, system } = process.cpuUsage(used);
store.close();
console.log(JSON.stringify({ status: response.status, bytes, seconds: (performance.now() - started) / 1000, cpu: (user + system) / 1e6, memory: most, sha256: hash.digest('hex') }));
