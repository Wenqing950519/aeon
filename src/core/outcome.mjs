// What came back with a task, short enough for a list. All of it can be a hundred thousand characters, so a list never
// reads that. FILL in store/schema.mjs says the same in SQL, for rows from before this line was kept.
import { hashOf, sameValue } from './canonical.mjs';

const LONGEST = 160;

const isText = (value) => typeof value === 'string';

function describe({ steps, action, ruling, report }) {
  if (Array.isArray(steps)) return { steps: steps.length };
  if (action) return { action };
  const text = [ruling?.public, report?.summary].find(isText);
  return text === undefined ? null : { text: [...text].slice(0, LONGEST).join('') };
}

export function outcomeOf(result) {
  const outcome = result && describe(result);
  return outcome ? JSON.stringify(outcome) : null;
}

export const readOutcome = (text) => (text ? JSON.parse(text) : null);

// Is this the report that was handed in? AEON keeps its fingerprint. Older tasks hold a second copy of the report instead.
export const isSameReport = async ({ sent, sent_hash: fingerprint }, report) =>
  (sent === undefined ? fingerprint === await hashOf(report) : sameValue(sent, report));
