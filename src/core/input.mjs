// Field readers for request bodies. Each returns a clean value or throws invalid_input.
import { AeonError } from './errors.mjs';

const refuse = (field, zh, en) => {
  throw new AeonError('invalid_input', { field, zh, en });
};

export const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

export const isInteger = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

// Some tools on Windows put a question mark in place of every Chinese character. Question marks are also valid
// punctuation and code. Look for runs where characters should be, such as ??1 and Alice ?? door???? hello.
// A question mark that could be ordinary punctuation tells us nothing about the original text.
const LOST_NAME = /^\?[a-z0-9]|\?{2,}[a-z0-9]|[0-9]\?{2,}|\uFFFD/iu;
const LOST_START = /^\?{4,}(?=[a-z0-9])/iu;
// A run in place of a word plus other damaged fragments in the same line.
// A single '??' between operands is common in code. Repeated punctuation at the end of a sentence is fine.
function lostWords(text) {
  if (!text.includes('??')) return false;
  return text.split(/\r?\n/u).some((line) => {
    const fragments = line.match(/\?{2,}/gu);
    return fragments?.length >= 2 && fragments.some((run) => run.length >= 3)
      && /(?:^|[ \t,;])\?{2,}[ \t]+[a-z0-9]/iu.test(line);
  });
}

export function isGarbled(text, field) {
  if (!/[?\uFFFD]/u.test(text)) return false;
  const visible = text.trim();
  if (!/[^?\s\uFFFD]/u.test(visible)) return field === 'name' || visible !== '?';
  if (field === 'name' && LOST_NAME.test(visible)) return true;
  return LOST_START.test(visible) || lostWords(visible) || /\uFFFD{2,}/u.test(visible);
}

// Looks at every text in the body, however deep it is.
export function refuseGarbled(body) {
  const waiting = [['', body]];
  while (waiting.length) {
    const [field, value] = waiting.pop();
    if (typeof value === 'string' && isGarbled(value, field)) throw new AeonError('garbled_text', { field });
    if (value && typeof value === 'object') for (const [key, inner] of Object.entries(value)) waiting.push([Array.isArray(value) ? field : key, inner]);
  }
}

export function onlyFields(input, allowed) {
  for (const field of Object.keys(input)) {
    if (!allowed.includes(field)) refuse(field, '不是這裡可用的欄位。', 'is not accepted here');
  }
}

// Characters as a person counts them: an emoji or a rare Chinese character is one, not two.
export const lengthOf = (text) => [...text].length;

// Nobody sees these and nobody means to send them: control codes, spaces without width, marks that turn the writing
// around, and a second alphabet without shapes, which many models read all the same. What holds an emoji or a rare
// Chinese character together stays: the flag of Scotland, for one, is a black flag and up to seven of those letters.
const UNSEEN = /[[\p{Cc}--[\t\n\r]]\u00AD\u061C\u180E\u200B\u200E\u200F\u202A-\u202E\u2060-\u2069\uFEFF]|(?<!\u{1F3F4}[\u{E0020}-\u{E007E}]{0,6})[\u{E0000}-\u{E007F}]/gv;
const SEEN = /[^\p{C}\p{Z}\p{DI}\u2800]/u;
const ONE_LINE = 120; // Up to this long a field is a name, a title, a label or an id.

const withoutUnseen = (text) => text.replace(/[\u2028\u2029]/g, '\n').replace(UNSEEN, '');

const MAX_DEPTH = 100; // No request goes anywhere near. Looking much further down would use up the room there is for it.

// A body as somebody would see it: every text in it, however deep it is, without what cannot be seen.
export function asSeen(value, depth = 0) {
  if (typeof value === 'string') return withoutUnseen(value);
  if (!value || typeof value !== 'object') return value;
  if (depth === MAX_DEPTH) throw new AeonError('invalid_json');
  if (Array.isArray(value)) return value.map((inner) => asSeen(inner, depth + 1));
  return Object.fromEntries(Object.entries(value).map(([field, inner]) => [field, asSeen(inner, depth + 1)]));
}

function clean(value, max, keepWhitespace) {
  const seen = withoutUnseen(value);
  if (!SEEN.test(seen)) return keepWhitespace && !seen.trim() ? seen : '';
  const text = max > ONE_LINE ? seen : seen.replace(/[\t\n\r]+/g, ' ');
  return keepWhitespace ? text : text.trim();
}

// `fallback` makes the field optional. An empty string counts as missing.
export function readText(input, field, { max = 200, fallback, keepWhitespace = false } = {}) {
  const value = input[field];
  if (value === undefined || value === null || value === '') {
    if (fallback !== undefined) return fallback;
    return refuse(field, '必須填寫。', 'is required');
  }
  if (typeof value !== 'string') return refuse(field, '必須是文字。', 'must be text');
  const text = clean(value, max, keepWhitespace);
  if (fallback === undefined && !(keepWhitespace ? text.trim() : text)) return refuse(field, '必須填寫。', 'is required');
  if (text.length > max && lengthOf(text) > max) return refuse(field, `不能超過 ${max} 個字。`, `must be at most ${max} characters`);
  return text;
}

export function readInteger(input, field, { min, max, fallback }) {
  const value = input[field] ?? fallback;
  if (!isInteger(value, min, max)) refuse(field, `必須是 ${min} 到 ${max} 的整數。`, `must be an integer from ${min} to ${max}`);
  return value;
}

export function readOption(input, field, options, fallback) {
  const value = input[field] ?? fallback;
  if (!options.includes(value)) refuse(field, `必須是 ${options.join('、')} 其中之一。`, `must be one of ${options.join(', ')}`);
  return value;
}

export function readFlag(input, field, fallback = false) {
  const value = input[field] ?? fallback;
  if (typeof value !== 'boolean') refuse(field, '必須是 true 或 false。', 'must be true or false');
  return value;
}

export function readObject(input, field, fallback) {
  const value = input[field] ?? fallback;
  if (!isObject(value)) refuse(field, '必須是物件。', 'must be a JSON object');
  return value;
}

export function readList(input, field, { min = 0, max = 50, fallback } = {}) {
  const value = input[field] ?? fallback;
  if (!Array.isArray(value) || value.length < min || value.length > max) {
    refuse(field, `必須是 ${min} 到 ${max} 項的清單。`, `must be a list of ${min} to ${max} entries`);
  }
  return value;
}

// For one person out of many: what is refused also says whose it is.
export async function readOneOf(index, person, read) {
  try {
    return await read();
  } catch (error) {
    if (!(error instanceof AeonError) || error.code !== 'invalid_input') throw error;
    const { field, zh, en } = error.details;
    const who = typeof person?.name === 'string' && person.name.trim() ? `，${clean(person.name, ONE_LINE).slice(0, ONE_LINE)}` : '';
    return refuse(field, `${zh}（第 ${index + 1} 位${who}）`, `${en} (entry ${index + 1})`);
  }
}
