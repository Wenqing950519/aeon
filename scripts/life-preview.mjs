// Local, explicitly separate preview. A restart leaves all existing preview activity untouched.
import { populatePreview } from './life-preview-data.mjs';
import { openLocalAeon } from './local.mjs';

process.env.AEON_DATA = 'test-results/life-preview';
process.env.AEON_PORT ||= '8811';
process.env.AEON_MODE = 'local';
const base = openLocalAeon();
try {
  const made = await populatePreview(base.ctx);
  console.log(made ? '已在獨立資料夾建立四位示範居民，完成十二步街區探索。' : '接續先前的示範紀元。');
} finally {
  base.close();
}

await import('./dev.mjs');
