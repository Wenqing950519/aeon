// Finds the answer in what a person pasted from a chat AI: one JSON object, usually with talk around
// it. The answer becomes research data, so when it is not clear which object is meant, or when the
// real answer may be the part that cannot be read, nothing is taken.
import { sameValue } from './canonical.mjs';
import { asSeen, isObject } from './input.mjs';
import { JSON_ONLY } from './prompt-parts.mjs';
import { REPORT_FIELDS } from './tasks.mjs';

const MAX_LOOKING = 2_000_000; // Characters read in all while looking: twenty times the longest paste.
const MISS = 4000; // What a failed attempt costs on top of reading its text twice, in characters.
const MAX_DEPTH = 100;

// The field that tells an answer from other objects. Looking back on a step has no field that must be there.
const MARKER = { turn: 'kind', steps: 'steps|kind', host: 'public', assignment: 'summary', choice: 'kind', review: 'for|open_question|goal|lesson|publish' };
const WRAPPERS = ['action', 'report', 'ruling', 'answer'];
const BESIDE = ['for', 'lesson']; // What may stand next to a wrapped answer instead of inside it.
const QUOTE = '["\'‘’`]';
const COLON = '\\s*[:：=]';

// An opening brace followed by something like a field: a quote, a bare name with a colon, or the
// field every answer has, somewhere before the next brace. Other braces are ordinary writing.
const openings = (marker) => new RegExp(`\\{(?=\\s*(?:${QUOTE}|\\}|\\w+${COLON})|[^{}]*\\b(?:${marker})${QUOTE}?${COLON})`, 'g');

// Chat AIs like typographic characters. Each is replaced by exactly one other, so positions stay the same.
const PLAIN = { '“': '"', '”': '"', '„': '"', '＂': '"', '｛': '{', '｝': '}' };
const repair = (text) => text.replace(/[“”„＂｛｝]/g, (char) => PLAIN[char]);

// Index just past the brace that closes the one at `start`, or -1. Braces inside strings do not count.
export function closingBrace(text, start) {
  let depth = 0;
  let quoted = false;
  for (let index = start; index < text.length && depth <= MAX_DEPTH; index += 1) {
    const char = text[index];
    if (quoted && char === '\\') index += 1;
    else if (char === '"') quoted = !quoted;
    else if (!quoted && char === '{') depth += 1;
    else if (!quoted && char === '}') {
      depth -= 1;
      if (depth === 0) return index + 1;
    }
  }
  return -1;
}

export function tryParse(text) {
  try {
    return asSeen(JSON.parse(text)); // Only now, because what nobody sees may be written as \u….
  } catch {
    return null; // Not JSON; the caller keeps the place in mind and looks further along.
  }
}

function readFrom(text, start) {
  const end = closingBrace(text, start);
  const source = end === -1 ? null : text.slice(start, end);
  return { start, end: end === -1 ? text.length : end, value: source && tryParse(source), source };
}

// Every readable object and every fragment that looks like one but cannot be read, in order. Returns
// null when there are too many broken ones to go through in a reasonable time.
function findFragments(text, marker) {
  const repaired = repair(text);
  const versions = repaired === text ? [text] : [text, repaired];
  const found = [];
  let next = 0;
  let looked = 0;
  for (const { index: start } of repaired.matchAll(openings(marker))) {
    if (start < next) continue;
    let fragment;
    for (const version of versions) {
      fragment = readFrom(version, start);
      const length = fragment.end - start;
      looked += fragment.value ? length : 2 * length + MISS;
      if (looked > MAX_LOOKING) return null;
      if (fragment.value) break;
    }
    found.push(fragment);
    if (fragment.value) next = fragment.end;
  }
  return found;
}

function outsideFields(value, taken) {
  const others = Object.entries(value).filter(([name]) => !taken.includes(name));
  return others.length ? JSON.stringify(Object.fromEntries(others)) : '';
}

const REPORT_ANSWER = [...REPORT_FIELDS, ...BESIDE];

function reportAnswer(value, outside = '') {
  const answer = Object.fromEntries(Object.entries(value).filter(([name]) => REPORT_ANSWER.includes(name)));
  return { answer, lost: outside + outsideFields(value, REPORT_ANSWER) };
}

// For a report, even a second wrapper holding the same answer, or a field overwritten by the selected wrapper, is
// outside the chosen answer. Every other kind still passes its selected object through as it was written.
function answersIn(value, marker, kind) {
  const isAnswer = (candidate) => marker.split('|').some((name) => Object.hasOwn(candidate, name));
  const isReport = kind === 'assignment';
  if (isAnswer(value)) return [isReport ? reportAnswer(value) : { answer: value, lost: '' }];
  const wrappers = WRAPPERS.filter((name) => isObject(value[name]) && isAnswer(value[name]));
  const beside = Object.fromEntries(BESIDE.filter((name) => name in value).map((name) => [name, value[name]]));
  if (!isReport) {
    const lost = outsideFields(value, [...wrappers, ...BESIDE]);
    return wrappers.map((name) => ({ answer: { ...beside, ...value[name] }, lost }));
  }
  return wrappers.map((name) => {
    const carried = BESIDE.filter((field) => !Object.hasOwn(value[name], field));
    return reportAnswer({ ...beside, ...value[name] }, outsideFields(value, [name, ...carried]));
  });
}

// Steps that came as a bare list: nothing but commas between them, and the brackets of the list around them.
function areOneList(text, answers) {
  const between = answers.slice(1).map(({ start }, index) => text.slice(answers[index].end, start).trim());
  return answers.length > 1 && between.every((gap) => gap === ',') && /\[\s*$/.test(text.slice(0, answers[0].start)) && /^\s*\]/.test(text.slice(answers.at(-1).end));
}

// What is written besides the answers, without the marks that a chat AI puts around code.
function besides(text, answers) {
  const places = new Map(answers.map(({ start, end }) => [start, end]));
  let rest = text;
  for (const [start, end] of [...places].reverse()) rest = `${rest.slice(0, start)}\n${rest.slice(end)}`;
  return rest.replace(/```[\w-]*|`/g, '').trim();
}

// Only the matching fence around the selected object is formatting. Everything else is still part of the paste.
function aroundReport(text, { start, end }) {
  const before = text.slice(0, start);
  const after = text.slice(end);
  const opening = /(?:^|\n)[ \t]*```(?:json)?[ \t]*\r?\n[ \t]*$/i.exec(before);
  const closing = /^[ \t]*\r?\n[ \t]*```[ \t]*(?:\r?\n|$)/.exec(after);
  if (opening && closing) return `${before.slice(0, opening.index)}\n${after.slice(closing[0].length)}`.trim();
  return `${before}\n${after}`.trim();
}

function afterString(text, start) {
  for (let index = start + 1; index < text.length; index += 1) {
    if (text[index] === '\\') index += 1;
    else if (text[index] === '"') return index + 1;
  }
  return text.length;
}

function afterWhitespace(text, start) {
  let index = start;
  while (index < text.length && ' \t\r\n'.includes(text[index])) index += 1;
  return index;
}

// The object already parsed, so only field names can be followed by a colon outside strings.
// Check the names from that same source, because JSON.parse keeps only the last value of a repeated field.
function hasRepeatedFields(text) {
  const objects = [];
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '{') objects.push(new Set());
    else if (char === '}') objects.pop();
    else if (char === '"') {
      const end = afterString(text, index);
      if (text[afterWhitespace(text, end)] === ':') {
        const name = JSON.parse(text.slice(index, end));
        const fields = objects.at(-1);
        if (fields.has(name)) return true;
        fields.add(name);
      }
      index = end - 1;
    }
  }
  return false;
}

const refuse = (problem) => ({ answer: null, problem });
const UNREADABLE = refuse('answer_unreadable');
const NOTHING = refuse(null);

// No answer was found. An assignment may be ordinary writing with code in it, so there only a
// fragment with the field every report has counts as a failed answer.
function explainMissing(text, { kind, marker, fragments, broken }) {
  if (kind !== 'assignment') {
    // A readable object that is no answer is passed on, because the check says best what is wrong with it.
    return broken.length ? UNREADABLE : { answer: fragments.at(-1)?.value ?? null, problem: null };
  }
  const marks = [...repair(text).matchAll(new RegExp(`${QUOTE}(?:${marker})${QUOTE}${COLON}|\\{\\s*(?:${marker})${COLON}`, 'g'))];
  return marks.some(({ index }) => broken.some(({ start, end }) => start <= index && index < end)) ? UNREADABLE : NOTHING;
}

// Several answers count as one when they say the same. When the last one names the text it answers, what stands before it
// without that name was an example. Null when nobody can tell which one is meant.
function meantAmong(answers, isMeant) {
  const last = answers.at(-1);
  const rivals = isMeant(last.answer) ? answers.filter(({ answer }) => isMeant(answer)) : answers;
  return rivals.every(({ answer }) => sameValue(answer, last.answer)) ? last : null;
}

// Returns { answer, problem, beside, lost }: the one answer, the writing around it and what its wrapper held besides, or
// null with the code of the refusal.
// Both are null when the text holds nothing that looks like an answer. `marker`: the names of fields that tell an answer,
// for an answer whose fields are not known beforehand. `isMeant` tells an answer that is surely the one.
export function findAnswer(text, kind, { marker = MARKER[kind], isMeant = () => false } = {}) {
  // The text for the AI carried straight back, with its examples. They look just like answers.
  if (text.includes(JSON_ONLY)) return refuse('prompt_pasted');
  const fragments = findFragments(text, marker);
  if (!fragments) return kind !== 'assignment' || repair(text).includes(`"${marker}"`) ? UNREADABLE : NOTHING;

  const answers = fragments.flatMap(({ value, start, end, source }) => (value ? answersIn(value, marker, kind) : []).map((found) => ({ ...found, start, end, source })));
  const holdsMarker = new RegExp(`"(?:${marker})"\\s*:`);
  // A readable object with an answer hidden deeper inside is as unclear as a broken one.
  const broken = fragments.filter(({ value, start, end }) => !value || (!answersIn(value, marker, kind).length && holdsMarker.test(repair(text.slice(start, end)))));
  if (!answers.length) return explainMissing(text, { kind, marker, fragments, broken });

  if (kind === 'steps' && !broken.length && areOneList(text, answers)) return { answer: { steps: answers.map(({ answer }) => answer) }, problem: null, beside: besides(text, answers) };
  const last = meantAmong(answers, isMeant);
  if (!last) return refuse('many_answers');
  // A broken fragment before the answer was a first try. One after it, or around it, may be the real answer.
  if (broken.some(({ end }) => end > last.start)) return UNREADABLE;
  // The same field at the start of a later line: an answer whose braces are missing.
  const strayField = new RegExp(`^[ \\t]*${QUOTE}?(?:${marker})${QUOTE}?${COLON}`, 'm');
  if (strayField.test(repair(text.slice(last.end)))) return UNREADABLE;
  if (kind === 'assignment' && hasRepeatedFields(last.source)) return UNREADABLE;
  const beside = kind === 'assignment' ? aroundReport(text, last) : besides(text, answers.filter(({ answer }) => sameValue(answer, last.answer)));
  return { answer: last.answer, problem: null, lost: last.lost, beside };
}
