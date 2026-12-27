// The sample data on the settings page. Before anything is cleared the page says what goes, and names what the person
// worked with: that stays, unless they give it up here.
import { button, person, rows } from '../components.mjs';
import { openForm, pickField } from '../forms.mjs';
import { openOverlay, runAction, toast } from '../overlay.mjs';
import { icon } from '../icons.mjs';
import { fill, h } from '../ui.mjs';

const TEXT = {
  on: '紀元裡有示範的居民和世界，都由示範代打跑出來，不是 AI。',
  off: '載入幾位示範居民和三個世界，先看看紀元怎麼運作。',
  seed: '載入示範資料', seeded: '示範資料載入好了。',
  clear: '清除示範資料', title: '要清除示範資料嗎？',
  goes: (what) => `會刪掉${what}，連同裡面的任務和紀錄。刪掉就不能復原。`,
  nothing: '示範的居民和世界你都動過，所以會先留著。',
  safe: '你自己建立的都不會動。',
  worked: '這些你動過，會留著', choose: '不要的就打勾，跟著一起刪掉。',
  needed: '這些別的地方還用得到，一定會留著',
  world: '世界', people: (count) => `裡面的 ${count} 位居民也會留著`,
  cleared: '示範資料清除了。', left: (what) => `示範資料清除了，留下${what}。`, untouched: '沒有刪掉任何東西。',
  leftTitle: '有些示範資料還留著', leftText: '剛才又有人動過，或是別的地方還用得到，所以沒有刪。居民不需要的話，可以到他的頁面讓他退休。', seen: '知道了',
};

const REASONS = {
  world: {
    alert: '你處理它的警示時寫了備註', pause: '你寫了暫停的原因', ruling: '你當過主持人', paste: '你貼回過聊天 AI 的回答',
    ai: '你的 AI 在裡面做過事', key: '有一條連線只給這個世界用', other: '你在裡面做過事',
  },
  resident: {
    profile: '你改過他的資料', memory: '你改過他的記憶', lesson: '你改寫過他的心得，或寫了備註', task: '你交辦過任務給他',
    paste: '你替他貼回過聊天 AI 的回答', ai: '你的 AI 替他做過事', key: '有一條連線只給他用', other: '你替他做過事',
    world: '他在你開的世界裡', sample: '你存過他的樣本', life: '你讓 AI 幫他選過要做的事', demo_world: '他在留下的示範世界裡',
  },
};

export const reasonWords = (type, name) => REASONS[type][name];

const amount = ({ worlds, residents }) => [worlds > 0 && ` ${worlds} 個示範世界`, residents > 0 && ` ${residents} 位示範居民`].filter(Boolean).join('和');
const count = (kept) => ({ worlds: kept.filter(({ type }) => type === 'world').length, residents: kept.filter(({ type }) => type === 'resident').length });

const entry = ({ type, id, why, residents, ...one }) => h('div.stack', null,
  type === 'world' ? h('span.row', null, icon('world'), h('span.clip', null, one.name), h('span.small.quiet', null, TEXT.world)) : person(one),
  h('span.small.soft', null, [...why.map((name) => reasonWords(type, name)), type === 'world' && TEXT.people(residents)].filter(Boolean).join('，')));

function tellWhatIsLeft(kept) {
  openOverlay({
    title: TEXT.leftTitle, width: 560, body: [h('p.soft', null, TEXT.leftText), rows(kept.map(entry), { tight: true })],
    foot: ({ close }) => button(TEXT.seen, { variant: 'primary', onclick: close }),
  });
}

function tell({ removed, kept }, expected) {
  const surprises = kept.filter(({ id, why }) => !expected.includes(id) && why.some((name) => name !== 'demo_world'));
  if (surprises.length) tellWhatIsLeft(surprises);
  else if (!removed.worlds && !removed.residents) toast(TEXT.untouched);
  else toast(kept.length ? TEXT.left(amount(count(kept))) : TEXT.cleared);
}

// Whoever stays only because of a world is named along with that world.
const workedOn = ({ kept }) => kept.filter(({ why }) => why.some((name) => name !== 'demo_world'));

function optionsFor(listed) {
  const worked = workedOn(listed);
  const [choices, needed] = [worked.filter((one) => one.may_go), worked.filter((one) => !one.may_go)];
  const goes = amount(listed.removed);
  return [
    h('p.soft', null, goes ? TEXT.goes(goes) : TEXT.nothing, TEXT.safe),
    choices.length > 0 && pickField({ name: 'also', label: TEXT.worked, help: TEXT.choose, multiple: true, options: choices.map((one) => ({ value: one.id, content: entry(one) })) }),
    needed.length > 0 && h('div.field', null, h('span.field-label', null, TEXT.needed), rows(needed.map(entry), { tight: true })),
  ];
}

async function clear(ctx, node) {
  const load = () => ctx.api.get('/aeon/clear-demo');
  let listed = await runAction(node, load);
  if (!listed) return;
  const fields = h('div.stack', null, optionsFor(listed));
  openForm({
    title: TEXT.title, action: TEXT.clear, danger: true, width: 560, fields: [fields],
    onSubmit: async ({ also = [] }) => {
      let result;
      try {
        result = await ctx.api.post('/aeon/clear-demo', { also, preview: listed.preview });
      } catch (error) {
        if (error.code === 'demo_changed') {
          listed = await load();
          fill(fields, optionsFor(listed));
        }
        throw error;
      }
      tell(result, workedOn(listed).map(({ id }) => id).filter((id) => !also.includes(id)));
      await ctx.refresh();
    },
  });
}

export const demoBlock = (ctx) => ctx.live({
  selector: 'div.settings-block',
  load: async () => ({ loaded: (await ctx.readOverview()).has_demo }),
  draw: ({ loaded }) => [
    h('p.soft.small', null, loaded ? TEXT.on : TEXT.off),
    loaded
      ? button(TEXT.clear, { onclick: (node) => clear(ctx, node) })
      : button(TEXT.seed, { onclick: (node) => ctx.act(node, () => ctx.api.post('/aeon/seed-demo'), { done: TEXT.seeded }) }),
  ],
});
