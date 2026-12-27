// Reads people from JSON, the form a chat AI likes best: a list, a list inside an object, one person, or names with what is
// said about each. When a quote or a bracket is missing, the others are still read, and what is left of that one is kept.
import { closingBrace, tryParse } from './find-answer.mjs';
import { isObject } from './input.mjs';
import { LISTS, complain, fieldOf, isTrait, put, start, wordsFor } from './people-found.mjs';

const QUOTE = '["\'“”]?';
const KEY = `\\{\\s*${QUOTE}[\\p{L}_]+${QUOTE}\\s*[:：]`;
const FIRST_KEY = new RegExp(KEY, 'u');
const NAMES_ONLY = /^\s*(?:```\w*\s*)?\[\s*["“]/;
// The brace a person begins with: a name comes before any other brace.
const PERSON = new RegExp(`\\{(?=[^{}]*?${QUOTE}(?:${wordsFor('name')})${QUOTE}\\s*[:：])`, 'giu');
const MOST_BROKEN = 4000; // Characters of a broken entry that are looked through.
const MOST_PROBLEMS = 300; // After so many, the rest would say the same.
// A value ends at its quote and a comma, a brace or the end of the line. Any of the quotes may be the one that is missing.
// A key is only looked for where a word begins.
const PAIR = new RegExp(`(?<![\\p{L}_])${QUOTE}([\\p{L}_]+)${QUOTE}\\s*[:：]\\s*${QUOTE}([^\\n{]*?)${QUOTE}\\s*(?=,\\s*${QUOTE}[\\p{L}_]+${QUOTE}\\s*[:：]|,?\\s*(?:\\}|\\n|$))`, 'gu');
const SAY = {
  nameless: '這一位沒有名字。', unreadable: '這裡少了引號、逗號或括號，讀不出名字。',
  partly: '這裡少了引號、逗號或括號，只讀到這些，請核對。', tooMany: '有問題的太多，從這裡起沒有再讀。請先修好前面的。',
};

export const holdsJson = (text) => FIRST_KEY.test(text) || NAMES_ONLY.test(text);

// Every object learns where it stands before anything is parsed, so that what is said about it names the right line.
const PLACE = '(place)';
const withPlaces = (text) => text.replace(/"[^"\\]*(?:\\.[^"\\]*)*"|\{(\s*\})?/gs, (all, isEmpty, at) => (all[0] === '{' ? `{"${PLACE}":${at}${isEmpty ?? ','}` : all));
// Chat AIs like typographic quotes and a comma after the last entry. JSON knows neither.
const repair = (text) => text.replace(/[“”„]/g, '"').replace(/,(\s*[}\]])/g, ' $1');
const parse = (text) => tryParse(withPlaces(text)) ?? tryParse(withPlaces(repair(text)));

function textOf(value, depth = 0) {
  if (Array.isArray(value)) return depth > 3 ? '' : value.map((entry) => textOf(entry, depth + 1)).filter(Boolean).join('、');
  return ['string', 'number'].includes(typeof value) ? String(value).trim() : '';
}

const partsOf = (value) => Object.entries(value).filter(([key]) => key !== PLACE);

function readPerson(found, line, value, text) {
  const person = start(found, line, '');
  for (const [key, part] of [...partsOf(value), ...(isObject(value.core) ? partsOf(value.core) : [])]) {
    const field = fieldOf(key);
    if (field === 'name') person.name = textOf(part);
    else if (LISTS.includes(field)) person[field] = [part].flat().map((entry) => textOf(entry)).filter(Boolean);
    else if (field) put(person, field, textOf(part));
    else if (key !== 'core') found.ignored.add(key);
  }
  if (person.name) return;
  found.people.pop();
  complain(found, line, text, SAY.nameless);
}

// What is still there of an entry whose quotes, commas or brackets do not add up.
function readBroken(found, line, text) {
  const person = start(found, line, '');
  for (const [, key, value] of text.slice(0, MOST_BROKEN).matchAll(PAIR)) {
    const field = fieldOf(key);
    if (field) put(person, field, value.trim());
  }
  person.notes.push(SAY.partly);
  if (person.name) return;
  found.people.pop();
  complain(found, line, text, SAY.unreadable);
}

const tellsAbout = (value) => isObject(value) && partsOf(value).some(([key]) => (fieldOf(key) ?? 'name') !== 'name' || isTrait(key));

// The people in a value, each { value, at } or { value, word } with the word to look for where it has no place of its own.
function peopleIn(value, depth = 0) {
  if (Array.isArray(value)) return value.map((entry) => (isObject(entry) ? { value: entry, at: entry[PLACE] } : { value: { name: textOf(entry) }, word: entry }));
  const parts = partsOf(value);
  if (parts.some(([key]) => fieldOf(key) === 'name')) return [{ value, at: value[PLACE] }];
  const inside = parts.map(([, part]) => part);
  const list = inside.find((part) => Array.isArray(part) && part.some(isObject)) ?? (parts.length === 1 && Array.isArray(inside[0]) ? inside[0] : null);
  if (list) return peopleIn(list);
  const under = inside.find((part) => isObject(part) && !tellsAbout(part));
  if (under && depth < 3) return peopleIn(under, depth + 1);
  return parts.filter(([, part]) => typeof part === 'string' || tellsAbout(part))
    .map(([name, part]) => ({ value: { ...(isObject(part) ? part : { persona: part }), name }, word: name, isKey: true }));
}

// A name in quotes, as a key before its colon or as an entry of its own.
function placeOf(text, { word, isKey }, from) {
  const quoted = JSON.stringify(word);
  for (let at = text.indexOf(quoted, from); at !== -1; at = text.indexOf(quoted, at + 1)) {
    if (/^\s*:/.test(text.slice(at + quoted.length, at + quoted.length + 20)) === Boolean(isKey)) return at;
  }
  return -1;
}

function readWhole(found, text, value, lineAt) {
  const straight = text.replace(/[“”„]/g, '"');
  let last = 0;
  let isFound = true; // Names written in another way than here are not looked for one by one.
  for (const { value: person, at, ...sought } of peopleIn(value)) {
    const place = at ?? (isFound ? placeOf(straight, sought, last) : last);
    isFound &&= place !== -1;
    last = Math.max(last, place);
    if (found.problems.length >= MOST_PROBLEMS) return complain(found, lineAt(last), text.slice(last, last + MOST_BROKEN), SAY.tooMany);
    readPerson(found, lineAt(last), person, text.slice(last, at === undefined ? last + 80 : Math.max(closingBrace(straight, last), last)));
  }
  return null;
}

// Entry by entry, where the whole does not add up.
function readPieces(found, text, lineAt) {
  const named = Array.from(text.matchAll(PERSON), ({ index }) => index);
  const keys = new RegExp(KEY, 'gu');
  let coming = 0;
  for (let key = keys.exec(text); key; key = keys.exec(text)) {
    const at = key.index;
    while (named[coming] <= at) coming += 1;
    const isNamed = named[coming - 1] === at;
    const own = text.slice(at, Math.min(named[coming] ?? text.length, isNamed ? text.length : at + MOST_BROKEN));
    if (found.problems.length >= MOST_PROBLEMS) return complain(found, lineAt(at), own, SAY.tooMany);
    const end = closingBrace(own, 0);
    const value = end === -1 ? null : parse(own.slice(0, end));
    if (value) readPerson(found, lineAt(at), value, own.slice(0, end));
    else if (isNamed) readBroken(found, lineAt(at), own);
    else if (!/[[:{]\s*$/.test(own)) complain(found, lineAt(at), own, SAY.unreadable);
    keys.lastIndex = value ? at + end : isNamed ? at + own.length : at + key[0].length;
  }
  return null;
}

export function readJson(found, text) {
  let line = 1;
  let counted = 0;
  const lineAt = (at) => {
    line += text.slice(counted, at).split('\n').length - 1;
    counted = Math.max(at, counted);
    return line;
  };
  const first = Math.max(text.search(FIRST_KEY), 0);
  const from = NAMES_ONLY.test(text) ? text.indexOf('[') : first - (/\[\s*$/.exec(text.slice(0, first))?.[0].length ?? 0);
  const own = text.slice(from, Math.max(text.lastIndexOf('}'), text.lastIndexOf(']')) + 1);
  const whole = parse(own);
  if (whole) readWhole(found, own, whole, (at) => lineAt(from + at));
  else readPieces(found, text, lineAt);
}
