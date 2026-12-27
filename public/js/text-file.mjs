// A text file somebody picked, in whatever way it was saved. A spreadsheet on a Chinese Windows saves its lists in Big5,
// and a browser reads everything as UTF-8 unless it is told: names would come in with holes, and stay that way.
import { button } from './components.mjs';
import { fill, h } from './ui.mjs';

const MARKED = [['utf-8', 0xEF, 0xBB, 0xBF], ['utf-16le', 0xFF, 0xFE], ['utf-16be', 0xFE, 0xFF]];

function decode(bytes, encoding) {
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

// A mark is definitive. Otherwise two valid readings may spell different names. Return both without
// picking a default, so that no text is replaced until somebody has checked the difference.
export async function readTextFile(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const marked = MARKED.find(([, ...mark]) => mark.every((byte, index) => bytes[index] === byte));
  const modern = decode(bytes, marked?.[0] ?? 'utf-8');
  const older = marked ? null : decode(bytes, 'big5');
  const text = modern ?? older;
  if (text === null || text.includes('\0')) throw new Error('not text');
  if (modern !== null && older !== null && modern !== older) return { choices: [modern, older] };
  return { text, isGuess: modern === null };
}

function passages([first, second]) {
  let at = 0;
  while (at < first.length && first[at] === second[at]) at += 1;
  const from = Math.max(0, at - 18);
  const end = at + 60;
  return [first, second].map((text) => (from ? '…' : '') + text.slice(from, end).replace(/^\p{Cs}|\p{Cs}$/gu, '') + (text.length > end ? '…' : ''));
}

// The current draft remains in place through cancellation, bad files and late answers from a previous selection.
export function fileChoice(input, area, { next, limit, issue, hint, unreadable, describe }) {
  const panel = h('div.stack', { hidden: true });
  let version = 0;
  input.addEventListener('change', async () => {
    const [file] = input.files;
    input.value = '';
    if (!file) return;
    const chosen = ++version;
    const current = () => chosen === version && input.isConnected;
    const submit = next();
    area.disabled = submit.disabled = true;
    fill(issue);
    fill(hint);
    function finish(text, note) {
      if (!current()) return;
      version += 1;
      if (text !== undefined) area.value = text;
      fill(hint, note);
      fill(panel);
      panel.hidden = true;
      area.disabled = submit.disabled = false;
      area.focus();
    }
    const cancel = button('不讀這個檔案', { variant: 'quiet', onclick: () => finish() });
    panel.hidden = false;
    fill(panel, h('p', { role: 'status' }, '正在讀取檔案…'), cancel);
    const read = file.size > limit ? null : await readTextFile(file).catch(() => null);
    if (!current()) return;
    if (!read) {
      finish();
      fill(issue, unreadable);
      return;
    }
    if (!read.choices) return finish(read.text, describe(file, read.isGuess));
    const ask = h('p', { tabindex: '-1' }, '這個檔案有兩種讀法。請對照原文，選出正確的字，整份檔案都會照這樣讀。兩種都不對時，請改貼原文。');
    const parts = passages(read.choices);
    fill(panel, ask, parts.map((part, index) => h('div.stack-tight', null,
      h('p.prose', null, part), button(index ? '用第二種讀法' : '用第一種讀法', { onclick: () => finish(read.choices[index], file.name) }))), cancel);
    ask.focus();
  });
  return panel;
}
