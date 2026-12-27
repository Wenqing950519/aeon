// Who will do what waits here: an AI that comes without being asked, one that has to be called, or nobody. The server
// decides that (src/core/helpers.mjs); `helpers` is its answer, and null where nothing waits that an AI could take.
import { button, copyField, mark } from '../components.mjs';
import { openDrawer } from '../overlay.mjs';
import { h, timeAgo } from '../ui.mjs';
import { HELPER_STATE } from '../words.mjs';

const TEXT = {
  said: {
    here: (label) => `「${label}」正在做另一件，做完會接著做。`,
    regular: (label, every) => `「${label}」會自己來，大約每${every === 1 ? '' : ` ${every} `}分鐘一次。`,
    full: () => '已經到了「同時最多幾位」的上限，做完一位才輪到下一位。',
    recent: (label) => `「${label}」剛剛連上過。沒有開始做的話，就請它回來。`,
    away: (label) => `「${label}」已經離開，要請它回來才會做。`,
    new: (label) => `「${label}」還沒接上，接上之後才會做。`,
    nobody: () => '現在沒有 AI 會來做。',
  },
  seen: '上次連上：',
  more: (count) => `另外 ${count} 條連線也可以做。`,
  callBack: '請它回來',
  look: '看怎麼接上',
  connect: '讓 AI 連進來',
  callTitle: (label) => `請「${label}」回來`,
  callText: '貼到你上次用它的那個 AI 工具：在同一個對話，或在同一個資料夾開新對話都可以。裡面沒有鑰匙，它會用自己存好的那一把。',
  callElse: '它如果說還沒接上，就到「連線」打開這一條，按「重新拿代碼」。',
};

// words: what to say to an AI that was here before.
export const callBack = (label, words) => openDrawer({
  title: TEXT.callTitle(label), width: 580,
  body: h('div.stack', null, h('p', null, TEXT.callText), copyField(words, { what: '這段話' }), h('p.small.soft', null, TEXT.callElse)),
});

// One that works on something frees the place it takes, so the limit is only worth a word when the others hold them all.
function stateOf({ full, named: [first] }) {
  if (!first) return 'nobody';
  return full && first.state !== 'here' ? 'full' : first.state;
}

// invite: where a new one is let in; without it this only says who comes. others: more ways to get it done.
// said: other words for some of the states.
export function whoComes(helpers, { words, invite, others = [], said }) {
  if (!helpers) return null;
  const [first] = helpers.named;
  const state = stateOf(helpers);
  const call = () => button(TEXT.callBack, { small: true, onclick: () => callBack(first.label, words) });
  const action = invite && {
    recent: call, away: call,
    new: () => button(TEXT.look, { small: true, href: `#/connect?open=${first.key_id}` }),
    nobody: () => button(TEXT.connect, { small: true, icon: 'connect', href: invite }),
  }[state];
  const sentence = { ...TEXT.said, ...said }[state](first?.label, first?.every);
  return h(`div.who-comes.is-${state}`, null,
    h('div.who-comes-said', null, mark({ ...HELPER_STATE[state], label: sentence }),
      state === 'away' && h('span.small.soft', null, TEXT.seen, timeAgo(first.last_seen)),
      helpers.total > 1 && h('span.small.soft', null, TEXT.more(helpers.total - 1))),
    action && h('div.row', null, action(), others));
}
