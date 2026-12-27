import { avatar, button, choice, emptyState } from '../components.mjs';
import { createRegion } from '../live.mjs';
import { openDrawer } from '../overlay.mjs';
import { fill, h, timeAgo } from '../ui.mjs';
import { lifeLink } from './life-controls.mjs';

const label = '街區留言板';

function post(entry, trace) {
  const { name, title, at, reply, observed } = entry;
  return h('li.district-post', null,
    h('div.row-wide', null, h('a.row.strong', { href: lifeLink(entry), 'data-focus': entry.id }, avatar(entry), h('span.clip', null, name)),
      h('span.small.quiet', null, timeAgo(at))),
    reply && h('p.small.soft', null, '順著 ', h('a.link', { href: lifeLink(reply) }, reply.name), ` 分享的「${reply.title}」讀下來`),
    h('h3', null, title), h('p.soft', null, observed),
    h('div.row', null,
      trace && reply && button('從哪一則開始的', { small: true, onclick: () => trace(entry.id) }),
      h('a.link.small', { href: `${lifeLink(entry)}?step=${entry.step}` }, `看第 ${entry.step} 步`)));
}

function board({ participants, posts, demo, thread }, trace) {
  if (thread) return h('section.stack', null,
    h('div.row-wide', null, h('h2', null, '這一串是怎麼來的'), button('回到全部', { small: true, onclick: () => trace() })),
    h('p.small.soft', null, '從最早的開始，最多 8 則。有人退出留言板的話，就只到他為止。'),
    thread.length ? h('ol.district-thread', null, thread.map((item) => post(item))) : emptyState({ text: '這則分享已經看不到了。' }));
  const replies = posts.filter((item) => item.reply).length;
  return h('section.stack', null,
    h('p.small.soft', { role: 'status' }, `${participants} 位${demo ? '示範' : ''}居民參加，最近分享了 ${posts.length} 則，其中 ${replies} 則是順著別人的分享讀的。`),
    posts.length ? h('ol', null, posts.map((item) => post(item, trace))) : emptyState({ text: '還沒有人分享。參加留言板的居民，可以在走完一步的時候分享讀到的街區資料。' }));
}

// ordinary, demo: whether anybody of the admin's own and of the samples takes part. The two never see each other.
function openBoard(ctx, { ordinary, demo }) {
  const content = h('div');
  let current;
  function show(value, thread) {
    ctx.regions.delete(current);
    current = createRegion({
      load: () => ctx.api.get('/life/board', { query: { demo: value, thread }, signal: ctx.signal }),
      draw: (data) => board(data, (id) => show(value, id)),
    });
    ctx.regions.add(current);
    fill(content, current.node);
    current.refresh();
  }
  const initial = ordinary ? '0' : '1';
  const filter = ordinary && demo && choice({
    label: '查看哪個留言板', value: initial, onChange: (value) => show(value),
    options: [{ label: '一般居民', value: '0' }, { label: '示範居民', value: '1' }],
  });
  openDrawer({
    title: label, width: 500,
    body: h('div.stack', null, filter, content),
    foot: h('p.small.soft', null, '這裡只有街區的資料，沒有居民的問題和記憶。每人最多 8 則，一共最多 40 則。'),
    onClose: () => ctx.regions.delete(current),
  });
  show(initial);
}

export const boardButton = (ctx, sharers) => (sharers.ordinary || sharers.demo) && button(label, { small: true, onclick: () => openBoard(ctx, sharers) });
