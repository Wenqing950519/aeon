// Reads the people out of what somebody pasted: 名字：個性 lines, a table copied from a spreadsheet, or JSON, with whatever
// a chat AI wrote around them. Nothing is stored here: the page shows what was understood before anybody is added.
import { AeonError } from './errors.mjs';
import { ORIGINALS } from './identity.mjs';
import { isGarbled, lengthOf, onlyFields, readText } from './input.mjs';
import { NAMELESS, beginList, complain } from './people-found.mjs';
import { holdsJson, readJson } from './people-json.mjs';
import { readLines } from './people-lines.mjs';
import { findTable, readTable } from './people-table.mjs';

const MOST = 200;
const MOST_LINES = 10_000;
const LONGEST = { name: [40, '名字'], persona: [2000, '個性'] };
const LONGEST_TEXT = 1_500_000;

// What would be refused once somebody presses 加入, or would stay broken for good, is said while it can still be put right.
function noteTexts(person) {
  for (const [field, [longest, label]] of Object.entries(LONGEST)) {
    if (person[field].includes('\uFFFD')) person.notes.push(`${label}裡有壞掉的字，請重新填。`);
    else if (isGarbled(person[field], field)) person.notes.push(`${label}看起來有壞掉的字，請從原文重新填。`);
    const length = lengthOf(person[field]);
    if (length > longest) person.notes.push(`${label}最多 ${longest} 個字，這裡有 ${length} 個，請改短。`);
  }
}

// However the list was written, nobody without a name gets through as if nothing were wrong.
function takeOutNameless(found) {
  for (const person of found.people) {
    person.persona = person.persona.replace(/(?<![\s，,、；;])[\s，,、；;]+$/u, '');
    if (!person.name) complain(found, person.line, person.persona, NAMELESS);
  }
  found.people = found.people.filter(({ name }) => name);
}

function noteNames(people) {
  const first = new Map();
  for (const person of people) {
    if (first.has(person.name)) person.notes.push(`和第 ${first.get(person.name)} 行同名。`);
    else first.set(person.name, person.line);
    if (/\p{Script=Han} \p{Script=Han}/u.test(person.name)) person.notes.push('名字裡有空格，請看一下後面的是不是個性。');
  }
}

function readWriting(found, lines) {
  const text = lines.slice(0, MOST_LINES).join('\n');
  const table = findTable(text);
  if (table) readTable(found, table);
  else readLines(found, text);
  if (lines.length > MOST_LINES) complain(found, MOST_LINES + 1, lines[MOST_LINES], `一次最多看 ${MOST_LINES} 行，從這一行起沒有讀進來。`);
}

// people: { line, name, persona, core, preferences, training, notes }, each with the line it came from. problems: lines that
// could not be read. skipped: lines that say nothing about anybody. ignored: headings that have no place in a resident.
export function readPeople(text) {
  const found = beginList();
  const plain = text.replace(/\r\n?/g, '\n');
  if (holdsJson(plain)) readJson(found, plain);
  else readWriting(found, plain.split('\n'));
  takeOutNameless(found);
  const rest = found.people.splice(MOST);
  if (rest.length) found.problems.push({ line: rest[0].line, text: rest[0].name, zh: `一次最多 ${MOST} 位，從這一行起的 ${rest.length} 位沒有讀進來。加入這一批之後，再貼剩下的。` });
  found.problems.sort((left, right) => left.line - right.line);
  found.people.forEach(noteTexts);
  noteNames(found.people);
  return { ...found, ignored: [...found.ignored] };
}

const namesHere = (store, era, names) => (era === 'living'
  ? store.list('residents', { where: { id: ORIGINALS, status: 'active', name: { in: names } }, columns: ['name'] })
  : store.list('cast_profiles', { where: { era_id: era, name: { in: names } }, columns: ['name'] }));

// era: the list they are about to join. Somebody of the same name stays who they are, so it only says that there will be two.
export async function readPeopleList({ store }, input) {
  onlyFields(input, ['text', 'era']);
  readText(input, 'text', { max: LONGEST_TEXT });
  const found = readPeople(input.text);
  if (!found.people.length && !found.problems.length) {
    throw new AeonError('invalid_input', { field: 'text', zh: '裡看不出有誰。每行寫一位，像「小滿：膽子小但很努力」。', en: 'names nobody' });
  }
  const era = readText(input, 'era', { max: 40, fallback: null });
  const known = new Set(era ? (await namesHere(store, era, found.people.map(({ name }) => name))).map(({ name }) => name) : []);
  for (const { name, notes } of found.people) if (known.has(name)) notes.push('已經有一位同名的居民，加入後會是兩位。');
  return found;
}
