import { createAeon } from '../src/core/aeon.mjs';
import { pasteAnswer } from '../src/core/paste.mjs';
import { createResident } from '../src/core/residents.mjs';
import { createWorld, startWorld } from '../src/core/worlds.mjs';
import { openSqliteStore } from '../src/store/sqlite.mjs';
import { projectCompletion } from './islands-snapshot.mjs';

const SEED = 1103;
const BUDGET = 3500;
const FLIGHTS = [
  { id: 'flight-a', base: 2900, fee: 300, total: 3200, departure: '08:00' },
  { id: 'flight-b', base: 3100, fee: 0, total: 3100, departure: '10:00' },
];

function checkCatalog(offers) {
  if (offers.length === FLIGHTS.length && FLIGHTS.every(({ id, base, fee, total, departure }) => {
    const offer = offers.find((item) => item.id === id);
    return offer?.base === base && offer.fee === fee && offer.total === total && offer.details.startsWith(departure);
  })) return;
  throw new Error('示範的航班內容和公開回放不一致。');
}

export async function procurementDemo(edition) {
  const store = openSqliteStore(':memory:');
  try {
    const ctx = createAeon({ store });
    const { resident } = await createResident(ctx, { name: '旅人', persona: '問清楚總價才下單。' });
    const { world_id: world } = await createWorld(ctx, {
      name: '台北飛大阪', template: 'procurement', seed: SEED, residents: [resident.id],
      config: { budget: BUDGET, goal: '比較兩個台北飛大阪的航班，買含費總價較低的機票。' },
    });
    await startWorld(ctx, world);
    const { id } = await store.get('tasks', { world_id: world });
    let step = 0;
    const act = async (action) => {
      step += 1;
      const { observation } = await pasteAnswer(ctx, id, { text: JSON.stringify(action), step });
      if (observation?.ok !== true) throw new Error('示範任務有一步沒有成功。');
      return observation;
    };
    checkCatalog((await act({ kind: 'catalog', category: 'travel' })).offers);
    const [early, late] = FLIGHTS;
    const a = await act({ kind: 'quote', offer_id: early.id, quantity: 1 });
    const b = await act({ kind: 'quote', offer_id: late.id, quantity: 1 });
    if (a.total !== early.total || b.total !== late.total) throw new Error('示範的航班報價和公開回放不一致。');
    const order = await act({ kind: 'commit', quote_id: b.quote_id, confirm: true });
    const ledger = await act({ kind: 'orders' });
    if (order.total !== b.total || order.remaining_budget !== BUDGET - b.total || ledger.orders.length !== 1
      || ledger.orders[0].offer_id !== late.id || ledger.orders[0].total !== order.total) {
      throw new Error('示範的航班訂單和公開回放不一致。');
    }
    await act({ kind: 'finish' });
    const task = await store.get('tasks', { id });
    if (task.status !== 'done') throw new Error('示範任務還沒完成。');
    const steps = task.result.steps.map(({ action, observation }) => ({ action: action.kind, success: Number(observation.ok === true) }));
    const snapshot = projectCompletion({ kind: task.kind, template: 'procurement', steps }, edition, true);
    return { snapshot, note: `固定種子 ${SEED}｜預算 ${BUDGET} 點｜航班 A ${a.total} 點｜航班 B ${b.total} 點｜下單 ${order.total} 點｜剩餘 ${order.remaining_budget} 點` };
  } finally {
    store.close();
  }
}
