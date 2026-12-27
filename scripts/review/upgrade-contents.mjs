// What an AEON of an earlier version holds when upgrade.mjs brings it up to date, and what goes on with it afterwards.
// Everything here is said in the words the first version already knew.
const PEOPLE = [
  { name: '海音', persona: '在港口長大，說話很慢。', core: { role: '船工', values: '守信用', boundaries: '不拿別人的東西' } },
  { name: '阿岑', persona: '仔細的倉庫管理員。「引號」、換行\n與 emoji 🚢 都要留著。', core: { role: '倉管', values: '秩序', boundaries: '沒有紀錄就不放行' }, auto_approve: true },
  { name: '小滿', persona: '剛到港口的學徒。', core: { role: '學徒', values: '學習', boundaries: '不裝懂' } },
];

const BUY = { kind: 'buy', quantity: 1 };

// Resolves to what is still open when the update comes: work in the hands of an AI, and a lesson nobody has looked at.
export async function fill({ api, agent }) {
  await api('POST', '/aeon/seed-demo', {});
  await api('POST', '/aeon/settings', { name: '小港', default_guidelines: '先問清楚再決定。', lease_minutes: 200 });
  await api('POST', '/rules', { rate: { value: 200 } });
  const ids = [];
  for (const person of PEOPLE) ids.push((await api('POST', '/residents', person)).resident.id);
  const [first, second, third] = ids;
  await api('POST', `/residents/${first}/memory/edit`, { items: [{ text: '潮水退了才好搬貨。', kind: 'lesson', importance: 7 }, { text: '我怕打雷。', kind: 'fact', importance: 4 }] });
  await api('POST', `/residents/${(await api('POST', '/residents', { name: '離開的人', persona: '已經搬走了。' })).resident.id}/retire`, {});

  const key = async (label, scope) => (await api('POST', '/keys', { label, scope })).secret;
  const { world: { id: market } } = await api('POST', '/worlds', { name: '市集', template: 'harbor', residents: ids, max_rounds: 20, seed: 7, purpose: '看貨不夠時怎麼辦。' });
  await api('POST', `/worlds/${market}/start`, {});
  await api('POST', `/worlds/${market}/demo-round`, {});
  const player = await key('市集的 AI', { type: 'world', world_id: market });
  const { task: turn } = await agent(player, 'next');
  await agent(player, 'act', { task_id: turn.id, action: BUY });
  for (const text of ['先看價錢再決定。', '人多的時候早點去。', '不要全部買完。']) await agent(player, 'lesson', { task_id: turn.id, text });
  const { task: held } = await agent(player, 'next');

  const { world: { id: buying } } = await api('POST', '/worlds', { name: '採購', template: 'procurement', residents: [first, third], seed: 3 });
  await api('POST', `/worlds/${buying}/start`, {});
  await api('POST', `/worlds/${buying}/demo-round`, {}).catch(() => null); // Everybody works alone here; some versions play it at once.
  await api('POST', `/worlds/${buying}/pause`, {}).catch(() => null);

  const worker = await key('寫報告的 AI', { type: 'assignment' });
  const give = async (title, resident) => (await api('POST', '/tasks', { title, brief: `${title}，寫三句話。`, ...(resident && { resident_id: resident }) })).task.id;
  await give('整理規則', first);
  const { task: done } = await agent(worker, 'next');
  await agent(worker, 'report', { task_id: done.id, report: { summary: '規則整理好了。', content: '內容很長。'.repeat(3000), memory_items: [{ text: '規則寫在牆上。', kind: 'fact', importance: 5 }] } });
  await agent(worker, 'alert', { task_id: done.id, summary: '這件任務的說明不清楚', detail: '缺少數量。' });
  await api('POST', `/tasks/${await give('取消掉的任務')}/cancel`, {});
  await give('查一下時刻表', second);
  const { task: report } = await agent(worker, 'next');
  await give('還沒有人做的任務', third);
  const closed = await api('POST', '/keys', { label: '撤銷的鑰匙', scope: { type: 'all' } });
  await api('POST', `/keys/${closed.key.id}/revoke`, {});

  const { lessons } = await api('GET', '/lessons?status=pending');
  const own = new Map(lessons.map((lesson) => [lesson.text, lesson.id]));
  const texts = ['先看價錢再決定。', '人多的時候早點去。', '不要全部買完。'].filter((text) => own.has(text));
  if (texts.length > 1) await api('POST', `/lessons/${own.get(texts[0])}/review`, { decision: 'approve', text: '先看價錢，再決定買多少。' });
  if (texts.length > 2) await api('POST', `/lessons/${own.get(texts[1])}/review`, { decision: 'reject', note: '太籠統' });
  return { market, buying, resident: first, player, worker, turn: held.id, report: report.id, lesson: own.get(texts.at(-1)) ?? null };
}

// The same AIs with the same keys hand in what they had in their hands, and the admin and the world go on.
export async function goOn({ api, agent }, { market, player, worker, turn, report, lesson }) {
  await agent(player, 'act', { task_id: turn, action: BUY });
  await agent(worker, 'report', { task_id: report, report: { summary: '時刻表查到了。', content: '每小時一班。' } });
  if (lesson) await api('POST', `/lessons/${lesson}/review`, { decision: 'approve' });
  await api('POST', `/worlds/${market}/demo-round`, {});
  await api('POST', `/worlds/${market}/demo-round`, {});
  await api('POST', '/residents', { name: '更新之後來的人', persona: '剛搬來。' });
}

// Every page somebody could open, as addresses both versions answer.
export const pages = ({ market, buying, resident, report }) => [
  '/overview', '/residents', `/residents/${resident}`, '/worlds', `/worlds/${market}`, `/worlds/${buying}`, `/worlds/${market}/events?limit=500`,
  `/worlds/${market}/export`, '/tasks', `/tasks/${report}`, '/lessons?status=pending', '/keys', '/alerts', '/rules', '/aeon/settings', '/aeon/export',
];
