// Fills local AEON with demo data: npm run seed
import { AeonError } from '../src/core/errors.mjs';
import { seedDemo } from '../src/core/demo.mjs';
import { openLocalAeon } from './local.mjs';

const base = openLocalAeon();
try {
  const { residents, worlds } = await seedDemo(base.ctx);
  console.log(`已建立 ${residents.length} 位示範居民和 ${Object.keys(worlds).length} 個示範世界。`);
} catch (error) {
  if (!(error instanceof AeonError)) throw error;
  console.error(error.zh);
  process.exitCode = 1;
} finally {
  base.close();
}
