import { explore } from './demo-decisions.mjs';
import { invoke } from '../src/core/agent.mjs';
import { createKey } from '../src/core/invite.mjs';
import { revokeKey } from '../src/core/keys.mjs';
import { configureLife } from '../src/core/life-state.mjs';
import { sampleResident } from '../src/core/research.mjs';
import { createResident } from '../src/core/residents.mjs';

export async function populatePreview(ctx) {
  if (await ctx.store.count('residents')) return false;
  const profiles = [
    { name: '晴川' }, { name: '冬青', persona: '常走路去圖書館，留意河岸的通行狀況。' },
    { name: '海月' }, { name: '小禾', persona: '留著一部老收音機，喜歡修理舊物。' },
  ];
  const residents = [];
  for (const profile of profiles) {
    const { resident } = await createResident(ctx, profile, { demo: true });
    residents.push(resident.id);
  }
  await configureLife(ctx, { residents, enabled: true, grant: 12, social: true });
  const { secret, key } = await createKey(ctx, { label: '示範街區', days: 1, scope: { type: 'life' }, step_limit: 12 });
  const client = async (operation, input) => {
    const { status, body } = await invoke(ctx, `life_${operation}`, { token: secret, input });
    if (status !== 200) throw new Error('無法建立示範經歷。');
    return body;
  };
  try {
    const result = await explore(client, { steps: 12 });
    if (result.saved !== 12) throw new Error('示範探索提前停止。');
  } finally {
    await revokeKey(ctx, key.id);
  }
  for (const id of residents) await sampleResident(ctx, id, {});
  return true;
}
