// The same immutable memory version and confirmed position must produce the same shortlist.
// The search input contains no private notes from other residents or raw web observations.
import { titleOf } from './district.mjs';

export const RECALL = 'life-recall-v1';

// Normalize quotations the same way at submission and at retrieval. A question
// may since have been proposed as a lesson and be awaiting a person's decision.
const wordsOnly = (text) => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

export async function withheldQuotes(store, residentId, other = []) {
  const hidden = await store.list('lessons', {
    where: { resident_id: residentId, status: { ne: 'approved' } }, columns: ['text'],
  });
  return quoteFilter(hidden, other);
}

export function quoteFilter(hidden, other = []) {
  const withheld = [...hidden.map(({ text }) => text), ...other].map(wordsOnly).filter(Boolean);
  return (value) => {
    const question = wordsOnly(value);
    return withheld.some((text) => text === question || (text.length >= 6 && question.includes(text)));
  };
}

function fragments(text) {
  const parts = new Set();
  for (const word of text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
    if (word.length <= 1) continue;
    for (let i = 1; i < word.length; i++) parts.add(word.slice(i - 1, i + 1));
  }
  return parts;
}

function context(life) {
  const previous = life.last?.verification === 'offline' ? life.last.title : '';
  return fragments([life.open_question, life.web_question, previous, ...life.next_options.map(titleOf)].join(' '));
}

export function recall(life, memory) {
  const priority = memory.items.toSorted((a, b) => b.importance - a.importance);
  if (priority.length <= 12) return priority;
  const focus = context(life);
  const keep = priority.slice(0, 8);
  const pool = priority.slice(8).map((entry) => {
    const shared = focus.intersection(fragments(entry.text)).size;
    return { entry, shared };
  });
  // Reserve space for the newest item, even if an older topic dominates the shortlist.
  const latest = memory.items.reduce((newest, item) => item.added >= newest.added ? item : newest);
  if (!keep.includes(latest)) keep.push(latest);
  for (const { entry } of pool.sort((a, b) => b.shared - a.shared)) {
    if (!keep.includes(entry)) keep.push(entry);
    if (keep.length === 12) break;
  }
  return keep;
}
