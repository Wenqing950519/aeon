// Finds the answer in what a person pasted from a chat AI: one JSON object, usually with talk around
// it. The answer becomes research data, so when it is not clear which object is meant, or when the
// real answer may be the part that cannot be read, nothing is taken.
import { sameValue } from './canonical.mjs';
import { isObject } from './input.mjs';

const MAX_LOOKING = 2_000_000; // Characters read in all while looking: twenty times the longest paste.
const MISS = 4000; // What a failed attempt costs on top of reading its text twice, in characters.
const MAX_DEPTH = 100;

const MARKER = { turn: 'kind', host: 'public', assignment: 'summary' };
const WRAPPERS = ['action', 'report', 'ruling', 'answer'];
const QUOTE = '["\'‘’`]';
const COLON = '\\s*[:：=]';

// An opening brace followed by something like a field: a quote, a bare name with a colon, or the
// field every answer has, somewhere before the next brace. Other braces are ordinary writing.
const openings = (marker) => new RegExp(`\\{(?=\\s*(?:${QUOTE}|\\}|\\w+${COLON})|[^{}]*\\b${marker}${QUOTE}?${COLON})`, 'g');

// Chat AIs like typographic characters. Each is replaced by exactly one other, so positions stay the same.
const PLAIN = { '“': '"', '”': '"', '„': '"', '＂': '"', '｛': '{', '｝': '}' };
const repair = (text) => text.replace(/[“”„＂｛｝]/g, (char) => PLAIN[char]);

// Index just past the brace that closes the one at `start`, or -1. Braces inside strings do not count.
function closingBrace(text, start) {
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

function tryParse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null; // Not JSON; the caller keeps the place in mind and looks further along.
  }
}

function readFrom(text, start) {
  const end = closingBrace(text, start);
  return { start, end: end === -1 ? text.length : end, value: end === -1 ? null : tryParse(text.slice(start, end)) };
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

// The answers one object holds: itself, or what it wraps, as in { "action": { ... } }. A lesson may
// sit beside a wrapped answer.
function answersIn(value, marker) {
  if (Object.hasOwn(value, marker)) return [value];
  const inner = WRAPPERS.map((name) => value[name]).filter((candidate) => isObject(candidate) && Object.hasOwn(candidate, marker));
  return inner.map((answer) => ('lesson' in value ? { lesson: value.lesson, ...answer } : answer));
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
  const marks = [...repair(text).matchAll(new RegExp(`${QUOTE}${marker}${QUOTE}${COLON}|\\{\\s*${marker}${COLON}`, 'g'))];
  return marks.some(({ index }) => broken.some(({ start, end }) => start <= index && index < end)) ? UNREADABLE : NOTHING;
}

// Returns { answer, problem }: the one answer, or null with the code of the refusal. Both are null
// when the text holds nothing that looks like an answer.
export function findAnswer(text, kind) {
  const marker = MARKER[kind];
  const fragments = findFragments(text, marker);
  if (!fragments) return kind !== 'assignment' || repair(text).includes(`"${marker}"`) ? UNREADABLE : NOTHING;

  const answers = fragments.flatMap(({ value, start, end }) => (value ? answersIn(value, marker) : []).map((answer) => ({ answer, start, end })));
  const holdsMarker = new RegExp(`"${marker}"\\s*:`);
  // A readable object with an answer hidden deeper inside is as unclear as a broken one.
  const broken = fragments.filter(({ value, start, end }) => !value || (!answersIn(value, marker).length && holdsMarker.test(repair(text.slice(start, end)))));
  if (!answers.length) return explainMissing(text, { kind, marker, fragments, broken });

  const last = answers.at(-1);
  if (!answers.every(({ answer }) => sameValue(answer, last.answer))) return refuse('many_answers');
  // A broken fragment before the answer was a first try. One after it, or around it, may be the real answer.
  if (broken.some(({ end }) => end > last.start)) return UNREADABLE;
  // The same field at the start of a later line: an answer whose braces are missing.
  const strayField = new RegExp(`^[ \\t]*${QUOTE}?${marker}${QUOTE}?${COLON}`, 'm');
  return strayField.test(repair(text.slice(last.end))) ? UNREADABLE : { answer: last.answer, problem: null };
}
