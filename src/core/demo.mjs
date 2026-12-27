// Demo data. Residents and worlds are written here; every number they show comes from playing
// them through the real engine with the script player.
import { sortSample } from './demo-work.mjs';
import { AeonError } from './errors.mjs';
import { onlyFields, readList } from './input.mjs';
import { proposeLesson } from './lessons.mjs';
import { dropPrompt } from './life-hold.mjs';
import { createResident } from './residents.mjs';
import { AS_SCRIPT, playRound } from './script-player.mjs';
import { ADMIN, requireAeonActive } from './settings.mjs';
import { AEON_LOG, previewCommand, transact } from './tx.mjs';
import { createWorld, startWorld } from './worlds.mjs';

const DEMO = { demo: true };

const RESIDENTS = [
  { name: '林潮', persona: '在港口長大的老船工。話不多，做事穩，習慣先看天氣再決定。', core: { role: '船工', values: '守信用、照顧新手', boundaries: '不拿別人的東西' } },
  { name: '米洛', persona: '愛聊天的市集小販。消息靈通，喜歡撮合別人的買賣。', core: { role: '小販', values: '熱鬧、互相幫忙', boundaries: '不騙人' } },
  { name: '阿岑', persona: '仔細的倉庫管理員。東西放哪裡都要寫清楚，討厭混亂。', core: { role: '倉管', values: '秩序、準確', boundaries: '沒有紀錄就不放行' } },
  { name: '蘇晴', persona: '好奇的年輕記者。遇到什麼都想問為什麼，會把看到的事記下來。', core: { role: '記者', values: '真相、公平', boundaries: '不寫沒查證的事' } },
  { name: '老周', persona: '退休的帳房先生。對數字很敏感，花錢之前一定先算一遍。', core: { role: '帳房', values: '節省、守預算', boundaries: '不超支' } },
  { name: '小滿', persona: '剛到港口的學徒。膽子小但很努力，常常請教別人。', core: { role: '學徒', values: '學習、感謝', boundaries: '不懂就問，不裝懂' } },
];

const SETTING = '入夜後的燈塔裡，三個人被暴風雨困住。燈快要熄了，補給只夠撐到天亮，無線電時好時壞。';

const LESSONS = [
  { text: '貨不夠的時候，早點下單也不一定買得到，先留一點點數比較安心。', kind: 'lesson', importance: 6 },
  { text: '貼公告會讓所有人都醒過來，有事要大家一起決定時再用。', kind: 'skill', importance: 5 },
];

// Doubles as the guard against two people pressing the button at once.
async function reserve(ctx) {
  await transact(ctx, async (tx) => {
    await requireAeonActive(tx);
    if (await tx.store.get('settings', { key: 'demo' })) throw new AeonError('demo_exists');
    tx.insert('settings', { key: 'demo', value: { seeded_at: tx.at } });
    tx.event(AEON_LOG, { kind: 'demo_seeded', actor: ADMIN });
  });
}

async function proposeLessons(ctx, worldId) {
  await transact(ctx, async (tx) => {
    const tasks = await tx.store.list('tasks', { where: { world_id: worldId, kind: 'turn', round: 1 }, limit: LESSONS.length });
    for (const [index, input] of LESSONS.entries()) await proposeLesson(tx, { task: tasks[index], input, who: AS_SCRIPT });
  });
}

export async function seedDemo(ctx) {
  await reserve(ctx);
  const ids = [];
  for (const input of RESIDENTS) ids.push((await createResident(ctx, input, DEMO)).resident.id);

  const { world_id: harbor } = await createWorld(ctx, {
    name: '晨間港口', template: 'harbor', residents: ids, max_rounds: 3, seed: 1101, config: { supply: 4 }, purpose: '觀察貨不夠分的時候，大家會怎麼買、怎麼溝通。',
  }, DEMO);
  await startWorld(ctx, harbor);
  while ((await ctx.store.get('worlds', { id: harbor })).status === 'running') await playRound(ctx, harbor);

  const [first, second, third] = ids.slice(3);
  const { world_id: lighthouse } = await createWorld(ctx, {
    name: '暴風雨燈塔', template: 'freeform', residents: [first, second, third], max_rounds: 5, mode: 'manual', seed: 1102, purpose: '看三個人在壓力下怎麼分工。',
    config: { setting: SETTING, roles: { [first]: '想把今晚發生的事完整記下來。', [second]: '負責分配補給。', [third]: '第一次在燈塔過夜，有點害怕。' } },
  }, DEMO);
  await startWorld(ctx, lighthouse);
  await playRound(ctx, lighthouse, { scripted: { s01: { kind: 'intent', do: '試著用無線電把求救訊息送出去。', say: '我把位置寫在 https://example.com/lighthouse 上了，誰來幫我確認？' } } });

  const { world_id: shop } = await createWorld(ctx, { name: '第一次採購', template: 'procurement', residents: [ids[4]], seed: 1103, purpose: '看居民會不會守住預算。' }, DEMO);
  await proposeLessons(ctx, harbor);
  return { residents: ids, worlds: { harbor, freeform: lighthouse, procurement: shop } };
}

const told = ({ goes, kept }) => ({ removed: { worlds: goes.worlds.length, residents: goes.residents.length }, kept });

// What clearing would do right now, so that a person can look before they decide.
export const previewClearing = (ctx) => previewCommand(ctx, async (tx) => {
  const sorted = await sortSample(tx);
  return { ...told(sorted), preview: sorted.preview };
});

function removeWorld(tx, id) {
  for (const table of ['tasks', 'seats', 'events', 'alerts']) tx.remove(table, { world_id: id });
  tx.remove('pieces', { owner: id });
  tx.updateAny('keys', { world_id: id, revoked_at: null }, { revoked_at: tx.at });
  tx.remove('worlds', { id });
}

function removeResident(tx, id) {
  dropPrompt(tx, id);
  for (const table of ['lessons', 'memory_versions', 'tasks', 'origins']) tx.remove(table, { resident_id: id });
  tx.remove('pieces', { owner: id });
  tx.updateAny('keys', { resident_id: id, revoked_at: null }, { revoked_at: tx.at });
  tx.remove('residents', { id });
}

// Removes the sample worlds and residents with everything attached to them. One that a person worked with stays, with the
// reason, unless they name it in `also`: demo-work.mjs decides. The button to clear is there as long as one could go.
export async function clearDemo(ctx, input) {
  onlyFields(input, ['also', 'preview']);
  const also = readList(input, 'also', { max: 500, fallback: [] });
  return transact(ctx, async (tx) => {
    const mark = await tx.store.get('changes', { id: 'contents' });
    if (mark) tx.require('changes', mark);
    else tx.require('changes', { id: 'contents' }, 0);
    const sorted = await sortSample(tx, also);
    if ((also.length || input.preview !== undefined) && input.preview !== sorted.preview) throw new AeonError('demo_changed');
    for (const id of sorted.goes.worlds) removeWorld(tx, id);
    for (const id of sorted.goes.residents) removeResident(tx, id);
    if (!sorted.kept.some((one) => one.may_go)) tx.remove('settings', { key: 'demo' });
    const answer = told(sorted);
    tx.event(AEON_LOG, { kind: 'demo_cleared', actor: ADMIN, data: answer.removed });
    return answer;
  });
}
