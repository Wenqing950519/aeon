// What one line of a pasted list says: its words without the marks around them, and where the name in them ends.
import { lengthOf } from './input.mjs';
import { fieldOf, hasHan, skip, wordsFor } from './people-found.mjs';

// ---- Marks before and around the words ----

export const FENCE = /^\s*(?:```|~~~)/;
const EMPTY = /^[-=*_[\]{},\s]*$/;
const NUMBER = '(?:\\d{1,3}|[０-９]{1,3}|[一二三四五六七八九十]{1,3})';
const MARKS = {
  heading: '#{1,6}(?=\\s)',
  point: '(?:[-–—+•·‧●○◦▪■□◆◇★☆✅✔☑➤►▶>👉🔹🔸📌]\\uFE0F?|\\*(?=\\s)|\\[[ xX]\\](?=\\s))',
  count: `(?:[(（]${NUMBER}[)）]|${NUMBER}(?:[.．](?!\\d)|[)）、])|[①-⑳])`,
};
const KINDS = Object.entries(MARKS).map(([kind, mark]) => [kind, new RegExp(`^${mark}`, 'u')]);
const ANY_MARK = Object.values(MARKS).join('|');
export const ALL_MARKS = new RegExp(`^(?:(?:${ANY_MARK})\\s*)+`, 'u');
export const ONLY_BULLET = new RegExp(`^(?:${ANY_MARK}|\\d{1,4})?$`, 'u');
const BOLD = /^(\*\*|__)[^*_]+\1\s*[：:]?$/;
const kindOf = (text) => KINDS.find(([, mark]) => mark.test(text))?.[0] ?? (BOLD.test(text) ? 'bold' : 'plain');

export const unmarked = (text) => text.replace(/\*\*|__|`/g, '').trim();
const QUOTED = /^[[\s]*(?:"([^"]*)"|'([^']*)'|“([^”]*)”)[\]\s,，]*$/u;
const unquoted = (text) => { const found = QUOTED.exec(text); return found ? (found[1] ?? found[2] ?? found[3]).trim() : text; };
const EXAMPLE = /^(?:例如|比如|範例|舉例|例)\s*[：:]\s*/u;
// A gap of two spaces, or one wide space, keeps apart what somebody lined up by hand.
const tidy = (raw) => (FENCE.test(raw) || EMPTY.test(raw) ? '' : unquoted(unmarked(raw.trim().replace(/[ \u00A0\u3000]{2,}|\u3000/g, '\t').replace(ALL_MARKS, '')).replace(EXAMPLE, '')));

const WIDTH = { '\t': 4, '\u3000': 2 };
const indentOf = (raw) => Array.from(/^\s*/.exec(raw)[0]).reduce((sum, char) => sum + (WIDTH[char] ?? 1), 0);

// ---- Where a name ends ----

const COLON = '[：:︰﹕∶]';
export const isOpen = (text) => new RegExp(`${COLON}\\s*$`, 'u').test(text);
const DIVIDER = new RegExp(`${COLON}|[\\t=|｜→>]|->|\\s-+\\s|-\\s|-(?=\\p{Script=Han})|[–—－─―]+|～(?=.)`, 'u');
const FRAMED = /^([【［「『])([^】］」』]{1,40})[】］」』]\s*(.*)$/u;
const BRACKETS = /^([^（(：:，,\t]{1,40}?)\s*[（(]([^（()）]*)[）)]\s*(.*)$/u;
const SPACED = [/^([\p{Script=Latin} .'’-]{1,40}) (\p{Script=Han}.*)$/u, /^(\p{Script=Han}{2,6}) (.{2,})$/u];
const TOLD = [/^(\p{Script=Han}{2,4}?)((?:是|很|喜歡|今年|負責|擔任|的?個性)\S.+)$/u, /^(\p{Lu}[\p{Script=Latin}.'’-]*(?: \p{Lu}[\p{Script=Latin}.'’-]*)*) ((?:is|has|likes|loves|works|always|never) .+)$/u];
const SAY = {
  onlySpace: '名字和個性之間只有空格，請看一下有沒有分對。',
  told: '這一行沒有把名字分開，名字是猜的，請核對。',
  namesToo: '逗號後面的也像名字，先當成他的個性，請核對。',
};

// 他, 很 or 喜歡 begin a sentence about somebody.
export const NO_NAME = /^(?:[他她它牠我你您常會很不最每有說例如因但而也還並以]|平常|所以|喜歡|討厭|大家|所有|全部)/u;
export const looksLikeName = (text) => !NO_NAME.test(text)
  && /^(?:[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}ー]{2,4}|\p{Script=Han}{1,5}[·・‧]\p{Script=Han}{1,6}|\p{Lu}[\p{Script=Latin} .'’-]{0,39}|\p{Script=Latin}+)$/u.test(text);

const about = (text) => unquoted(text.replace(/^[\s：:︰﹕∶，,、；;。|｜→>=\-–—－─―～/／]+/u, ''));
// A second half like this belongs to the first one: 膽子小，但很努力.
const GOES_ON = /^(?:但|也|又|而|所以|不過|卻|還|且|並|因|可|就)/u;

function cutAtComma(text) {
  const at = text.search(/[，,、；;／/]|。(?=.)/u);
  const before = text.slice(0, Math.max(at, 0)).trim();
  if (!before || lengthOf(before) > 20 || ('。、'.includes(text[at]) && !looksLikeName(before))) return null;
  const after = about(text.slice(at));
  const parts = after.split(/[，,、；;\s]+/u).filter(Boolean);
  return { before, after, isSentence: GOES_ON.test(after), doubt: parts.length > 1 && parts.every(looksLikeName) && SAY.namesToo };
}

// before: the name. after: what is said about it, empty where nothing tells where a name ends. isSure: what stands between
// them can be nothing else. isSentence: the second half goes on with the first. doubt: what to look at.
export function cut(text) {
  const framed = FRAMED.exec(text);
  if (framed) return { before: framed[2].trim(), after: about(framed[3]), isSure: '【［'.includes(framed[1]) };
  const brackets = BRACKETS.exec(text);
  if (brackets) {
    const [, before, aside, rest] = brackets;
    return { before: before.trim(), after: [!fieldOf(before) && aside.trim(), about(rest)].filter(Boolean).join('\n'), isSure: true };
  }
  const mark = DIVIDER.exec(text);
  if (mark) return { before: text.slice(0, mark.index).trim(), after: about(text.slice(mark.index)), isSure: true };
  // Amelia 細心 or 阿岳 話少但可靠. A short second part may just as well belong to the name.
  const spaced = SPACED.map((form) => form.exec(text)).find(Boolean);
  if (spaced) return { before: spaced[1].trim(), after: spaced[2].trim(), doubt: lengthOf(spaced[2]) < 5 && SAY.onlySpace };
  const told = lengthOf(text) > 4 && TOLD.map((form) => form.exec(text)).find(Boolean);
  if (told && fieldOf(told[1])) return { before: told[1], after: told[2].replace(/^是/u, ''), isSure: true };
  if (told && looksLikeName(told[1])) return { before: told[1], after: told[2], doubt: SAY.told };
  return cutAtComma(text) ?? { before: text, after: '' };
}

// 小滿、老周、小雨 or Amelia, Benedict, Celeste
export function namesIn(text) {
  const parts = text.split(/[、,]/).map((part) => unquoted(part.trim())).filter(Boolean);
  if (parts.some((part) => lengthOf(part) > 12 || /[，。：:（(]/u.test(part) || NO_NAME.test(part))) return [];
  const isList = text.includes('、') ? parts.length > 1 : parts.length > 2 && !hasHan(text) && new Set(parts.map((part) => /^\p{Lu}/u.test(part))).size === 1;
  return isList ? parts : [];
}

// 小滿 老周 小雨 or 小滿，老周，小雨, when that one line is all there is.
export function namesInOneLine(text) {
  const parts = text.split(/[\s，,；;／/]+/u).filter(Boolean);
  return parts.length > 2 && parts.every(looksLikeName) ? parts : [];
}

// ---- The lines of a list ----

// 名字：小滿，個性：膽子小 is one line with two parts.
const GAP = '[\\s，,；;|/]';
const NEXT_LABEL = new RegExp(`(?<!${GAP})${GAP}+(?=(?:${wordsFor()})\\s*[：:])`, 'iu');

// What a chat puts before each message, or on a line above it.
const CLOCK = '(?:(?:上午|下午|早上|晚上|凌晨|中午)\\s*)?\\d{1,2}[:：]\\d{2}(?:[:：]\\d{2})?(?:\\s*[ap]m)?';
const DAY = '(?:\\d{2,4}[/.-]\\d{1,2}(?:[/.-]\\d{1,4})?|今天|昨天)';
const SENT_AT = new RegExp(`^\\[?(?:${DAY},?\\s*)?${CLOCK}(?:,\\s*${DAY})?\\]?\\s+`, 'iu');
const SENDER = new RegExp(`^\\S.{0,40}?[\\s—–-]\\[?(?:${DAY},?\\s*)?${CLOCK}\\]?$`, 'iu');

// 1 小滿, 2 老周: a number without a mark after it, where they count on from line to line.
const COUNT = /^(\s*)(\d{1,3})\s+(?=\p{L})/u;
function countsOn(lines) {
  const numbers = lines.map((line) => COUNT.exec(line)?.[2]).filter(Boolean).map(Number);
  return numbers.length > 1 && numbers.every((number, at) => at === 0 || number === numbers[at - 1] + 1);
}

function withoutSender(found, lines) {
  const senders = lines.filter((line) => SENT_AT.test(line)).map((line) => line.replace(SENT_AT, '').split(/[\s:：]/u, 1)[0]);
  const sender = senders.length > 1 && new Set(senders).size === 1 ? senders[0].length : 0;
  return lines.map((raw, index) => {
    if (SENT_AT.test(raw)) return raw.replace(SENT_AT, '').slice(sender).replace(/^[\s:：]+/u, '');
    if (!SENDER.test(raw.trim())) return raw;
    skip(found, index + 1, raw.trim());
    return '';
  });
}

// { line, text, look, indent } and what cut() says about it. look: how the line stands there, apart from its words.
export function partsOf(found, text) {
  const lines = withoutSender(found, text.split('\n'));
  const isCounted = countsOn(lines);
  return lines.flatMap((raw, index) => {
    const own = isCounted ? raw.replace(COUNT, '$1') : raw;
    const indent = indentOf(own);
    const look = `${indent} ${kindOf(own.trim())}`;
    return tidy(own).split(NEXT_LABEL).filter(Boolean).map((part) => ({ line: index + 1, text: part, look, indent, ...cut(part) }));
  });
}

// 居民 1：小滿，膽子小 counts people, while 居民 1：愛笑 gives one that name. 第 1 位 is never a name.
const COUNTED = new RegExp(`^(第\\s*${NUMBER}\\s*[位個名號]|(?:${wordsFor('name')}|角色|人物)\\s*(?:${NUMBER}|[A-Z]))(?:\\s*(?:${COLON}|[.、．-])\\s*|\\s+|$)`, 'iu');

// The parts without such a count, and what it looked like if it could have been a name.
export function withoutCounts(parts) {
  const counted = parts.map((part) => ({ part, count: COUNTED.exec(part.text) })).filter(({ count }) => count);
  const rests = counted.map(({ part, count }) => cut(part.text.slice(count[0].length)));
  const isNever = counted.every(({ count }) => count[1].startsWith('第'));
  const saysMore = parts.length > counted.length || rests.every(({ after }) => after);
  if (!counted.length || !rests.every(({ before }) => !before || looksLikeName(before)) || (!isNever && !saysMore)) return { parts };
  const own = new Map(counted.map(({ part, count }, at) => [part, { ...part, text: part.text.slice(count[0].length), ...rests[at] }]));
  // 居民 1 on a line of its own only counts where the name comes below it.
  const kept = parts.flatMap((part, at) => (!own.has(part) || own.get(part).text ? [own.get(part) ?? part] : fieldOf(parts[at + 1]?.before ?? '') === 'name' ? [] : [part]));
  return { parts: kept, count: isNever || rests.every(({ before }) => !before) ? null : counted[0].count[1] };
}
