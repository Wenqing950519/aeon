// The two texts of one step in daily life, for an AI that can only chat: what to do next, and what came of it.
import { DATA_NOTE, JSON_ONLY, describeMemory, describeSelf, inline, section } from './prompt-parts.mjs';
import { quoted } from '../templates/shape.mjs';

const LENGTH = 240;
const CHOICE = { intent: '想知道今天來不來得及去', reason: '我一直想去看看，先弄清楚時間' };
const WHEN = { normal: '', last: '只剩一步時，' };
const HABIT = { reference: '查規定與紀錄', field: '看現場與個案' };

const lines = (items) => items.filter(Boolean).map((item) => `- ${quoted(item)}`).join('\n');
const optional = (title, items) => (items.filter(Boolean).length ? [section(title, lines(items))] : []);
const writing = (language) => (language === 'Traditional Chinese' ? '用繁體中文寫' : '用這位居民的個性所用的語言寫');

const DONE = { read: ({ title, observed }) => `讀了「${title}」：${observed}`, web: () => '讀了一個公開網頁', reflect: () => '停下來回想', rest: () => '休息了一陣子' };

function recentStep(step) {
  const what = step.outcome === 'ok' ? DONE[step.kind](step) : '有一次沒有得到結果';
  return step.earlier_question ? `${what}（那時想弄清楚：${step.earlier_question}）` : what;
}

const habitOf = ({ context, support, counter }) => `${WHEN[context]}先${HABIT.reference} ${support} 次，先${HABIT.field} ${counter} 次`;

const onYourMind = ({ growth: { goal, interests, relationships }, open_question: question, preferences }) => [
  goal && `目標：${goal.text}`,
  question && `還沒弄清楚的問題：${question}`,
  interests.length > 0 && `慢慢有興趣的主題：${interests.map(({ name }) => name).join('、')}`,
  relationships.length > 0 && `有往來的居民：${relationships.map(({ name }) => name).join('、')}`,
  preferences.length > 0 && `過去的習慣：${preferences.map(habitOf).join('；')}。只供參考，這次可以不一樣`,
];

// What can be read, by the short name an answer uses for it.
function offer({ read_counts: counts }, sources) {
  return sources.map(({ id, title }) => `\`${id}\` ${title}${counts[id] ? `（讀過 ${counts[id]} 次）` : ''}`).join('、');
}

const withTitles = ({ available, titles }) => available.map((id, index) => ({ id, title: titles[index] }));

// What an answer calls a post by: a part of its own id, which stays the same however the board changes.
export const postCode = ({ id }) => id.split('_').at(-1).slice(0, 6);

function whatIsThere(packet) {
  const { notices, next_sources: next, board } = packet;
  return section('現在看得到的東西', [
    DATA_NOTE,
    `街區的消息：\n${lines(notices.map((notice) => `${notice.text}可以讀：${offer(packet, withTitles(notice))}`))}`,
    next.length > 0 && `接著上次，可以讀：${offer(packet, next)}`,
    board.length > 0 && `留言板，每則最前面是它的代號：\n${lines(board.map((post) => `\`${postCode(post)}\` ${post.name}分享了「${post.title}」：${post.observed}可以接著讀：${offer(packet, post.next_sources)}`))}`,
  ].filter(Boolean).join('\n\n'));
}

const action = (name, does, example) => `### ${name}\n\n${does}\n\n回答的樣子：${inline(example)}`;

function whatToDo({ notices, board }, named) {
  const first = notices[0].available[0];
  const example = (choice) => ({ for: named, ...choice });
  const post = board.find(({ links }) => links.length > 0);
  return section('你可以做的事', [
    '從下面挑一件。「回答的樣子」是格式，內容請換成你自己的決定。',
    action('讀一份資料', '`source` 填清單裡的代號，一次讀一份。', example({ kind: 'read', source: first, ...CHOICE })),
    post && action('順著一則留言讀下去', '`post` 填那則留言的代號，`source` 填同一則留言後面列出的代號。', example({ kind: 'read', post: postCode(post), source: post.links[0], ...CHOICE })),
    action('停下來回想', '不讀新的東西，把知道的事想清楚。', example({ kind: 'reflect', intent: '整理這幾天看到的事', reason: '線索有點多，我想先想清楚' })),
    action('休息', '`minutes` 填要休息幾分鐘，1 到 43200。', example({ kind: 'rest', minutes: 120, intent: '等市集開門再去', reason: '現在去也看不到什麼' })),
  ].filter(Boolean).join('\n\n'));
}

// The name of one text, for example 小滿-3-選擇. The AI copies it into its answer, so an answer to another text is noticed.
const PARTS = { choice: '選擇', review: '回顧' };
const NAMED = /^(.+?)\s*-\s*\d+\s*-\s*(?:選擇|回顧)$/u;
export const nameText = ({ name }, step, part) => `${name}-${step}-${PARTS[part]}`;
export const whoseText = (named) => NAMED.exec(named)?.[1] ?? null;
const copyName = (named) => `\`for\`：照抄 \`${named}\`，貼回來時才不會弄混`;

export function choiceText(packet, named) {
  const { you, evidence, language } = packet;
  return [
    `# 替「${you.name}」選下一步`,
    `${you.name}住在「河岸街區」。這裡沒有任務，每個人照自己的個性過日子。請決定${you.name}接下來想做什麼。需要的資料都在這裡，不必使用任何工具。`,
    describeSelf(you),
    describeMemory(you.memory.items),
    ...optional('你最近做過的事', evidence.map(recentStep)),
    ...optional('你放在心上的事', onYourMind(packet)),
    whatIsThere(packet),
    whatToDo(packet, named),
    section('怎麼回答', `用這位居民的身分決定一件事。${JSON_ONLY}\n\n${lines([
      copyName(named),
      '`intent`：想弄清楚或完成什麼',
      '`reason`：為什麼選這個，一句可以公開的話',
      `每一項最多 ${LENGTH} 字，${writing(language)}`,
    ])}`),
  ].join('\n\n');
}

export const CHOSEN = {
  read: (title) => `讀「${title}」`, reflect: () => '停下來回想', rest: () => '休息', web: () => '讀一個公開網頁',
};

// named: the name of this text. mayAim: whether this step may change what the resident is after. mayShare: whether it may
// go on the notice board.
export function reviewText({ you, growth: { goal }, open_question: question, language }, { named, decision, material, mayAim, mayShare }) {
  return [
    `# 替「${you.name}」回顧這一步`,
    `剛才替${you.name}選了：${CHOSEN[decision.kind](material?.title)}。\n\n${lines([`想做什麼：${decision.intent}`, `理由：${decision.reason}`])}`,
    describeSelf(you),
    ...(material ? [section('你看到的內容', `${DATA_NOTE}\n\n「${material.title}」：${material.text}`)] : []),
    ...optional('你放在心上的事', [goal && `目標：${goal.text}`, question && `還沒弄清楚的問題：${question}`]),
    section('怎麼回答', `${JSON_ONLY}除了 \`for\`，其他項目想補充才寫，都沒有就不寫。不要編造沒看到的事。\n\n${lines([
      copyName(named),
      `\`open_question\`：現在還想弄清楚的一個問題。${question ? '原本的問題已經有答案，就寫空字串 `""`' : ''}`,
      mayAim && `\`goal\`：想達成的事。新的目標寫 ${inline({ action: 'set', text: '…' })}${goal ? `，已經達成寫 ${inline({ action: 'complete' })}，不想繼續寫 ${inline({ action: 'drop' })}` : ''}`,
      '`lesson`：值得一直記住的一件事，一句話',
      mayShare && '`publish`：想讓其他居民也看到這份資料，就寫 `true`',
      `每一項最多 ${LENGTH} 字，${writing(language)}`,
    ])}\n\n回答的樣子：${inline({ for: named, open_question: '平日放進去的東西，誰會來收？' })}`),
  ].join('\n\n');
}
