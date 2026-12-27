// An address records where a passage came from. The browser never opens it or fetches it.
import { button } from '../components.mjs';
import { FieldError, openForm, pickField, textField } from '../forms.mjs';
import { openDrawer, runAction } from '../overlay.mjs';
import { isResearch } from '../space.mjs';
import { formatDate, h } from '../ui.mjs';

const TEXT = {
  add: '固定教材', save: '儲存教材', done: '教材已固定。', view: '查看教材', name: '這份教材的名字',
  about: '保存這一刻的正文。日後書架或網頁有變動，實驗仍會使用同一份內容。每份合計最多 32 篇。',
  shelf: '從圖書館挑選', manual: '貼上文章', title: '文章標題', text: '正文', source: '來源網址',
  date: '取得時間（當地時間）', dateHelp: '使用網頁內容時，請一併填寫公開網址與取得時間。',
  requireDate: '請填寫取得網頁內容的時間。', needText: '請填寫文章標題和正文。', needOne: '請挑選一本書或貼上一篇文章。',
  more: '再加一篇', remove: '移除文章', edition: '內容指紋', at: '取得於', saved: '儲存於',
  fingerprint: '兩份教材的內容指紋相同，代表篇目、來源和正文都相同。',
};

function readArticle(values, suffix, passage) {
  const title = values['title' + suffix];
  const text = values['text' + suffix];
  const source = values['source' + suffix];
  const when = values['fetched_at' + suffix];
  if (!title && !text && !source && !when) return [];
  if (!title || !text) throw new FieldError((title ? 'text' : 'title') + suffix, TEXT.needText);
  if (source && !when) throw new FieldError('fetched_at' + suffix, TEXT.requireDate);
  // Form values trim their edges. A frozen passage must keep its indentation and trailing lines.
  return [{ title, text: passage.value, source, fetched_at: when ? new Date(when).toISOString() : undefined }];
}

function articles() {
  const list = h('div.form');
  const passages = new Map();
  let index = 0;
  function add(suffix) {
    const date = textField({ name: 'fetched_at' + suffix, label: TEXT.date, help: TEXT.dateHelp, optional: true });
    date.querySelector('input').type = 'datetime-local';
    const remove = () => { passages.delete(suffix); row.remove(); more.focus(); };
    const row = h('section.form', null,
      h('div.row-wide', null, h('h3', null, TEXT.manual), suffix && button(TEXT.remove, { small: true, onclick: remove })),
      textField({ name: 'title' + suffix, label: TEXT.title, optional: true, max: 80 }),
      textField({ name: 'text' + suffix, label: TEXT.text, optional: true, lines: 5, max: 128000 }),
      textField({ name: 'source' + suffix, label: TEXT.source, optional: true, placeholder: 'https://…', max: 500 }), date);
    passages.set(suffix, row.querySelector('textarea'));
    list.append(row);
    return row;
  }
  const more = button(TEXT.more, { small: true, icon: 'add', onclick: () => add(String(++index)).querySelector('input').focus() });
  add('');
  return { node: [list, h('div.row', null, more)], read: (values) => [...passages].flatMap(([suffix, passage]) => readArticle(values, suffix, passage)) };
}

async function freeze(ctx) {
  const shelf = isResearch ? [] : (await ctx.api.get('/library', { signal: ctx.signal })).books.filter(({ kind }) => kind === 'reading');
  if (ctx.signal.aborted) return;
  const documents = articles();
  openForm({
    title: TEXT.add, action: TEXT.save, kind: 'drawer', width: 600, done: TEXT.done,
    fields: [
      h('p.soft', null, TEXT.about), textField({ name: 'name', label: TEXT.name, max: 80 }),
      shelf.length > 0 && pickField({ name: 'book_ids', label: TEXT.shelf, multiple: true,
        options: shelf.map((book) => ({ value: book.id, content: book.title + ' · ' + book.pages + ' 頁' })) }),
      documents.node,
    ],
    onSubmit: async (values) => {
      const body = { name: values.name, book_ids: values.book_ids ?? [], documents: documents.read(values) };
      if (!body.book_ids.length && !body.documents.length) throw new FieldError('title', TEXT.needOne);
      await ctx.api.post('/corpora', body);
      await ctx.refresh();
    },
  });
}

export const freezeButton = (ctx) => button(TEXT.add, { icon: 'add', onclick: (node) => runAction(node, () => freeze(ctx)) });

async function view(ctx, id) {
  const { corpus } = await ctx.api.get('/corpora/' + encodeURIComponent(id), { signal: ctx.signal });
  if (ctx.signal.aborted) return;
  const byBook = Map.groupBy(corpus.content, (row) => row.book_id);
  const book = (entry, index) => h('details', { open: index === 0 },
    h('summary', null, entry.title, ' · ', entry.pages, ' 頁'),
    h('div.form', null,
      entry.source && h('p.small.soft', null, entry.source),
      entry.fetched_at && h('p.small.soft', null, TEXT.at, ' ', formatDate(entry.fetched_at)),
      byBook.get(entry.id).map((page) => h('div.stack-tight', null,
        h('p.tiny.quiet', null, '第 ', page.page, ' 頁'), h('p.prose', null, page.text)))));
  openDrawer({ title: corpus.name, width: 640, body: h('div.stack.experiment-reading', null,
    h('p.small.soft', null, TEXT.saved, ' ', formatDate(corpus.created_at)),
    h('details', null, h('summary.small', null, TEXT.edition), h('p.small.soft', null, TEXT.fingerprint), h('p.small', null, corpus.corpus_hash)),
    corpus.books.map(book)) });
}

export const viewCorpus = (ctx, id) => button(TEXT.view, { small: true, onclick: (node) => runAction(node, () => view(ctx, id)) });
