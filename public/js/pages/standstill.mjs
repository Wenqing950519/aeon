// What still stands still after AEON was resumed or an alert was dealt with, with the buttons that set it going again.
// One switch turned back on is easily taken for everything.
import { button, mark } from '../components.mjs';
import { openOverlay, runAction, toast } from '../overlay.mjs';
import { fill, h } from '../ui.mjs';
import { WORLD_STATUS } from '../words.mjs';

const TEXT = {
  running: '紀元恢復了，沒有世界停著。',
  resumed: (count) => `紀元恢復了，還有 ${count} 個世界停著`,
  resumedText: '這些世界是各自停下來的，不會跟著紀元一起恢復。看過原因，要繼續的就按恢復。',
  world: (name) => `「${name}」還停著`,
  worldText: '警示標成已處理了，世界不會自己恢復。確定沒問題，就讓它繼續。',
  aeon: '嚴重警示都處理完了',
  aeonText: '整個紀元還停著，所有 AI 都在等。按下去之後就能繼續。',
  more: (count) => `標成已處理了。還有 ${count} 則嚴重警示，全部處理完才能恢復紀元。`,
  handled: '標成已處理了。',
  resume: '恢復', resumeAll: '全部恢復', resumeAeon: '恢復紀元', later: '先停著', close: '關閉', alerts: '先處理警示',
  allBack: '都恢復了。',
};

const goTo = (path) => { location.hash = `#${path}`; };

// at: { api, refresh }
function showWorlds(at, worlds, { title, text }) {
  const blocked = worlds.filter(({ critical }) => critical);
  let waiting = worlds.filter(({ critical }) => !critical);
  const places = new Map();
  const resume = async (node, chosen) => {
    await runAction(node, async () => {
      for (const { id } of chosen) {
        await at.api.post(`/worlds/${id}/resume`);
        fill(places.get(id), mark(WORLD_STATUS.running));
        waiting = waiting.filter((world) => world.id !== id);
      }
    });
    await at.refresh();
    if (waiting.length || blocked.length) return fill(foot, footer());
    overlay.close();
    toast(TEXT.allBack);
  };
  const footer = () => [
    button(TEXT.later, { onclick: () => overlay.close() }),
    waiting.length > 0 && button(waiting.length > 1 ? TEXT.resumeAll : TEXT.resume, { variant: 'primary', onclick: (node) => resume(node, waiting) }),
  ];
  const row = (world) => {
    const place = h('span');
    places.set(world.id, place);
    if (world.critical) fill(place, button(TEXT.alerts, { small: true, onclick: () => goTo('/alerts') }));
    else if (worlds.length > 1) fill(place, button(TEXT.resume, { small: true, onclick: (node) => resume(node, [world]) }));
    return h('li', null, h('div.grow', null, h('strong', null, world.name), h('p.small.soft', null, world.reason)), place);
  };
  const foot = h('div.row');
  const overlay = openOverlay({ title, width: 500, body: h('div.stack', null, h('p', null, text), h('ul.rows', null, worlds.map(row))), foot });
  fill(foot, footer());
}

export async function resumeAeon(at, node) {
  const answer = await runAction(node, async () => {
    try {
      const resumed = await at.api.post('/aeon/resume');
      await at.refresh();
      return resumed;
    } catch (error) {
      if (error.code === 'unacked_critical') goTo('/alerts');
      throw error;
    }
  });
  if (!answer) return;
  const { worlds } = answer.still;
  if (worlds.length) showWorlds(at, worlds, { title: TEXT.resumed(worlds.length), text: TEXT.resumedText });
  else toast(TEXT.running);
}

function offerAeon(at) {
  const overlay = openOverlay({
    title: TEXT.aeon, width: 440, body: h('p', null, TEXT.aeonText),
    foot: ({ close }) => [button(TEXT.later, { onclick: close }), button(TEXT.resumeAeon, { variant: 'primary', onclick: async (node) => { await resumeAeon(at, node); overlay.close(); } })],
  });
}

// still: what the answer said. worldId: where the alert came from. Another world that somebody stopped on purpose is not brought up.
export function afterAlert(at, still, worldId) {
  if (still.aeon_paused) return still.critical ? toast(TEXT.more(still.critical)) : offerAeon(at);
  const world = still.worlds.find(({ id }) => id === worldId);
  if (world && !world.critical) return showWorlds(at, [world], { title: TEXT.world(world.name), text: TEXT.worldText });
  return toast(TEXT.handled);
}
