// Reads people from writing: one on each line, or a few lines for each, the way it comes out of a chat or a document.
// First it looks at how the whole list is written, then it goes line by line. Whatever could be read in two ways carries a
// note, so that the page shows where to look.
import { lengthOf } from './input.mjs';
import { NAMELESS, complain, fieldOf, has, hasHan, isTrait, put, readRow, skip, start, withName } from './people-found.mjs';
import { NO_NAME, cut, isOpen, looksLikeName, namesIn, namesInOneLine, partsOf, withoutCounts } from './people-marks.mjs';

const LONGEST_NAME = 40;
const SAY = {
  whose: '前面沒有名字，不知道這是誰的。',
  unclear: '看不出名字在哪裡。請寫成「名字：個性」。',
  oneLine: '看不出這是一串名字，還是一位和他的個性，先當成一串名字，請核對。',
  unlike: '其他人寫成「名字：…」，這一行沒有，先當成另一位，請核對。',
  onlyName: '這一行沒有個性，看不出是不是名字，請核對。',
  title: '這一行也可能是標題。如果是，請拿掉他。',
  counted: (label) => `「${label}」先當成編號。如果那就是名字，請改過來。`,
  twice: (label) => `「${label}」寫了兩次，請看一下是不是少了一位。`,
  joined: (line, text) => `第 ${line} 行「${text}」放進他的個性了。如果是另一位，請拆開。`,
};

const TALK = /^(?:以下|以上|這是|這些|請|注意|備註|提醒|附註|註|總計|合計|共|好的|沒問題|當然|希望|如果|(?:here|note|sure|these|please)\b)/iu;
const ABOUT_A_LIST = /名單|清單|如下|\d\s*位|位居民|\b(?:residents|list)\b/iu;
const isTalk = (text) => TALK.test(text) || ABOUT_A_LIST.test(text) || /[。！？!?～~]$/u.test(text);

// ---- How the list is written ----

const COLON = /[：:︰﹕∶]/u;
const DIVIDERS = [COLON, /\t/, /[，,]/u, /、/, /[|｜]/u, /[/／]/u, /\s*[-–—－=]+\s*/u, /\s+/u];
const AND = /[\s和與及跟、，,；;／/|｜+＋&：:【】［］「」『』→>=\-–—－]+/u;
const plainField = (text) => fieldOf(text.replace(/[（(][^（()）]*[）)]/gu, ''));
const LONGEST_HEADING = 100;

// 名字：個性, or 姓名／個性／角色. Such a line names nobody. It says what stands where in the lines below it.
function headingOf(text) {
  if (text.length > LONGEST_HEADING) return null;
  const isHeading = (fields) => fields.every(Boolean) && fields.includes('name') && fields.some((field) => !['name', 'order'].includes(field));
  for (const divider of DIVIDERS) {
    const own = text.split(divider).map(plainField);
    const fields = withName(divider === COLON && own.length > 2 && !own[0] ? own.slice(1) : own); // 格式：名字：個性
    const isValue = divider === COLON && own.length === 2 && own[1] === 'name'; // 角色：學生 says who somebody is.
    if (isHeading(fields) && !isValue) return { divider, fields };
  }
  // 名字和個性, or 【名字】個性
  const words = text.split(AND).filter(Boolean).map(plainField);
  return isHeading(words) && words[0] === 'name' ? { divider: COLON, fields: ['name', 'persona'] } : null;
}

// Which lines stand below which: those of another look that come between lines of the first one, as points do below names.
function belowIn(looks) {
  const since = new Map();
  const below = new Map();
  const order = [...new Set(looks)];
  for (const look of looks) {
    const later = [...since.get(look) ?? []].filter((other) => order.indexOf(other) > order.indexOf(look));
    if (later.length) below.set(look, new Set([...below.get(look) ?? [], ...later]));
    for (const [owner, others] of since) if (owner !== look) others.add(look);
    since.set(look, new Set());
  }
  return below;
}

// How lines look, where they do not all look the same. Otherwise a name alone on a line is told from a line that says more.
function looksOf(parts) {
  if (new Set(parts.map(({ look }) => look)).size > 1) return { lookOf: ({ look }) => look, below: belowIn(parts.map(({ look }) => look)) };
  const lookOf = ({ before, after }) => (!after && looksLikeName(before) ? 'name' : 'words');
  const below = belowIn(parts.map(lookOf));
  below.delete('words');
  return { lookOf, below, isByWords: true };
}

// 財務部 above 小滿：膽子小 and 老周：愛算帳 is the title of a group. The people are the lines below it.
function takeOutGroups({ lookOf, below, isByWords }, parts, isAbout) {
  const areNames = (look) => parts.filter((part) => lookOf(part) === look)
    .every(({ before, isSure }) => looksLikeName(before) && !isAbout(before) && (isSure || below.has(look)));
  const groups = new Set();
  for (const [owner, others] of below) if (!isByWords && [...others].some(areNames)) groups.add(owner);
  for (const owner of groups) below.delete(owner);
  return groups;
}

// nameLabel: what a person begins with if they begin with a label. named: how many do. others: heads that are no labels
// of ours but come again and again in a list that has some, such as 最怕的事. open: a label whose words come on the next line.
function styleOf(parts) {
  const written = parts.filter(({ text, before, heading }) => !heading && !TALK.test(text) && !ABOUT_A_LIST.test(before));
  const heads = written.filter(({ after }) => after).map(({ before }) => before);
  const labels = written.filter(({ text }) => !isTalk(text)).map(({ before }) => fieldOf(before));
  const nameLabel = !labels.includes('name') && labels.includes('role') && labels.every(Boolean) ? 'role' : 'name';
  const times = Map.groupBy(heads, (head) => head);
  const hasLabels = heads.some((head) => fieldOf(head) || isTrait(head));
  const named = heads.filter((head) => fieldOf(head) === nameLabel).length;
  // Where nobody begins with a label, 老周 written twice is two people of that name.
  const isOther = (head) => hasLabels && head !== heads[0] && !fieldOf(head) && (named > 0 || !looksLikeName(head));
  const others = new Set([...times].filter(([head, all]) => all.length > 1 && isOther(head)).map(([head]) => head));
  const looks = looksOf(written);
  const groups = takeOutGroups(looks, written, (head) => fieldOf(head) || isTrait(head) || others.has(head));
  return { ...looks, groups, nameLabel, others, named, isMixed: heads.length > 0, open: null, owner: null };
}

// ---- Line by line ----

// style.owner is the line the last person began with.
function begin(found, part, name, persona, style) {
  style.owner = part;
  style.open = null;
  return start(found, part.line, name, persona);
}

function beginAll(found, part, names, style) {
  names.forEach((name) => begin(found, part, name, '', style));
  return names.length > 0;
}

// 名字： with nothing after it stands above a list of names, unless the other labels go on below. Then somebody has no name.
function readEmptyLabel(found, part, field, style) {
  const next = fieldOf(part.next?.before ?? '');
  if (field !== style.nameLabel) style.open = found.people.length && field !== 'order' ? { field, isNew: true } : null;
  else if (isOpen(part.text) && next && next !== field) begin(found, part, '', '', style);
}

function readLabel(found, part, style) {
  const { line, text, before: label, after } = part;
  const field = fieldOf(label);
  style.open = null;
  if (!after) return readEmptyLabel(found, part, field, style);
  if (field === 'order') return null;
  if (field === style.nameLabel) {
    const { before, after: persona, isSentence } = cut(after);
    return beginAll(found, part, namesIn(after), style) || (isSentence ? begin(found, part, after, '', style) : begin(found, part, before, persona, style));
  }
  const current = found.people.at(-1);
  if (!current) return complain(found, line, text, SAY.whose);
  if (has(current, field)) current.notes.push(SAY.twice(label));
  return put(current, field, after);
}

const isBelow = (part, { below, lookOf, owner }) => Boolean(owner && below.get(lookOf(owner))?.has(lookOf(part)));

// After 個性： the next line says it, unless that line is the next person, who has labels of their own.
function fillsOpen({ text, next }, { open, nameLabel }) {
  const label = fieldOf(next?.before ?? '');
  return !looksLikeName(text) || (open.isNew && !(label && label !== nameLabel));
}

// 他…, 最怕的事：…, or 膽子小，但很努力 can only be about somebody who is there already.
const isAboutLast = ({ before, isSentence }, { others, named }, current) => isSentence || others.has(before)
  || (NO_NAME.test(before) && lengthOf(before) <= LONGEST_NAME) || (named > 0 && before === current.name);

// Does a line without a label go on about the last person, or does it begin with another one?
function goesOn(part, style, current) {
  const { before, after, isSure, last } = part;
  if (style.open) return fillsOpen(part, style);
  if (isAboutLast(part, style, current)) return true;
  const isName = looksLikeName(before);
  if (isBelow(part, style)) return part.indent > style.owner.indent || !(after && isSure && isName);
  if (!style.named) return !after && Boolean(last?.after) && /[，,、；;]$/u.test(last.text);
  if (after || style.named === 1) return !isName;
  const next = fieldOf(part.next?.before ?? '');
  return !(isName && next && next !== style.nameLabel && has(current, next));
}

function goOn(part, style, current) {
  const { line, text, before, after, isSure } = part;
  const isKnown = style.others.has(before) ? style.named > 1 : after ? !isSure : isBelow(part, style);
  const couldBeName = looksLikeName(before) && before !== current.name && !isKnown;
  if (couldBeName && !style.open) current.notes.push(SAY.joined(line, before));
  put(current, style.open?.field ?? 'persona', text);
  if (style.open) style.open.isNew = false;
}

// A line that begins somebody.
function readPerson(found, part, style) {
  const { line, text, before, after, doubt } = part;
  if (after ? lengthOf(before) > LONGEST_NAME && /[，。！？]/u.test(before) : isTalk(before)) return skip(found, line, text);
  if (!after && lengthOf(before) > (hasHan(before) ? 12 : LONGEST_NAME)) return complain(found, line, text, SAY.unclear);
  const person = begin(found, part, before, after, style);
  if (doubt && !style.heading) person.notes.push(doubt);
  if (!after && style.isMixed && !looksLikeName(before) && !/\s/.test(before)) person.notes.push(SAY.onlyName);
  if (style.named) person.notes.push(SAY.unlike);
  return person;
}

function readPart(found, part, style) {
  const { line, text, before, after } = part;
  const current = found.people.at(-1);
  // 學生 alone on a line is a label above a list, and a word about somebody below a name.
  const field = fieldOf(before);
  if (field && (field !== 'name' || after || isOpen(text) || !current)) return readLabel(found, part, style);
  if (after && isTrait(before)) return current ? put(current, 'persona', text) : complain(found, line, text, SAY.whose);
  if (!after && style.groups.has(style.lookOf(part))) return skip(found, line, text);
  if (TALK.test(text)) return skip(found, line, text);
  if (!before) return complain(found, line, text, NAMELESS);
  if (current && goesOn(part, style, current)) return goOn(part, style, current);
  if (beginAll(found, part, namesIn(text), style)) return null;
  if (ABOUT_A_LIST.test(before)) return beginAll(found, part, namesIn(after), style) || skip(found, line, text);
  return readPerson(found, part, style);
}

function cellsOf(text, { divider, fields }) {
  const cells = [];
  let rest = text;
  for (let mark = divider.exec(rest); mark && cells.length < fields.length - 1; mark = divider.exec(rest)) {
    cells.push(rest.slice(0, mark.index).trim());
    rest = rest.slice(mark.index + mark[0].length);
  }
  return [...cells, rest.trim()];
}

// A line below a heading with the same dividers is a row. Two columns are read like any other line that says who and how.
function readBelow(found, part, style) {
  const { line, text, before, isSure } = part;
  const { heading } = style;
  const current = found.people.at(-1);
  if (!heading || TALK.test(text) || fieldOf(before) || (heading.fields.length === 2 && isSure) || (current && isAboutLast(part, style, current))) return false;
  const cells = cellsOf(text, heading);
  if (cells.length < 2) return false;
  readRow(found, { line, cells }, heading.fields);
  Object.assign(style, { owner: part, open: null });
  return true;
}

// Some pages put every cell on a line of its own: 名字, 個性, 小滿, 膽子小, 老周, 愛算帳.
function readCells(found, parts) {
  const width = parts.findIndex(({ text }) => !fieldOf(text));
  const fields = withName(parts.slice(0, Math.max(width, 0)).map(({ text }) => fieldOf(text)));
  const cells = parts.slice(width);
  if (width < 2 || !fields.includes('name') || cells.length % width || cells.some(({ before, after }) => after && fieldOf(before))) return false;
  for (let at = 0; at < cells.length; at += width) readRow(found, { line: cells[at].line, cells: cells.slice(at, at + width).map(({ text }) => text) }, fields);
  return true;
}

export function readLines(found, text) {
  const { parts: own, count } = withoutCounts(partsOf(found, text));
  const parts = own.map((part) => ({ ...part, heading: headingOf(part.text) }));
  const names = parts.length === 1 ? namesInOneLine(parts[0].text) : [];
  if (names.length) names.forEach((name) => start(found, parts[0].line, name));
  if (names.length) found.people[0].notes.push(SAY.oneLine);
  if (names.length || readCells(found, parts)) return;
  const style = styleOf(parts);
  for (const [at, part] of parts.entries()) {
    Object.assign(part, { last: parts[at - 1], next: parts[at + 1] });
    if (part.heading) style.heading = part.heading;
    else if (!readBelow(found, part, style)) readPart(found, part, style);
  }
  const [first] = found.people;
  if (count) first?.notes.push(SAY.counted(count));
  // 名字：風格 above lines of another kind may be a heading in words that are not known here.
  if (style.named === 1 && first?.line === parts[0].line && !first.persona && !first.core && parts[1]?.isSure) first.notes.push(SAY.title);
}
