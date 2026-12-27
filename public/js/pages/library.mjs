import { button, pageFrame, panel } from '../components.mjs';
import { FieldError, openForm, textField } from '../forms.mjs';
import { icon } from '../icons.mjs';
import { confirmAction } from '../overlay.mjs';
import { formatDate, h } from '../ui.mjs';
import { pageLabel, readBook } from './library-reader.mjs';

const TITLE = '圖書館';
const SHELVES = {
  reading: { title: '書架', add: '新增教材', icon: 'lesson', note: '教材已存在館內，居民在離線探索時也能自由選讀。' },
  resource: { title: '學習入口', add: '新增學習入口', icon: 'search', note: '本場開啟自主公開搜尋時，居民可以自行查找公開資料。書目線索可用來辨認書名與版本。' },
};

// Stored links are validated by the server. Only turn absolute HTTPS URLs into browser links.
function sourceOf(value) {
  if (typeof value !== 'string' || !/^https:\/\//i.test(value) || /[\\\s#@]/u.test(value)) return null;
  const url = URL.parse(value);
  if (!url || url.port || url.username || url.password) return null;
  const host = url.hostname;
  if (!/^[a-z\d.-]+\.[a-z][a-z\d-]+$/i.test(host) || /\.(?:invalid|example|test|onion|local|localhost|localdomain|internal|home|corp|lan|intranet|private|arpa|nip\.io|sslip\.io)$/i.test(host)) return null;
  return url;
}

function addBook(ctx, shelf, reading) {
  openForm({
    title: shelf.add, action: '上架', done: '已上架。', width: 540,
    fields: [
      textField({ name: 'title', label: '標題', max: 80 }),
      textField({ name: 'description', label: '簡介', max: 240, lines: 2, optional: true }),
      textField({ name: 'source', label: '來源網址', max: 500, optional: reading, placeholder: 'https://…' }),
      reading
        ? textField({ name: 'text', label: '正文', max: 32000, lines: 8, help: '貼上可以分享的正文，上架時會自動分頁。' })
        : textField({ name: 'query', label: '建議查詢詞', max: 80, optional: true }),
    ],
    onSubmit: async (values) => {
      if (values.source && !sourceOf(values.source)) throw new FieldError('source', '請填寫以 https:// 開頭的公開網址。');
      await ctx.api.post('/library', values);
      await ctx.refresh();
    },
  });
}

async function archive(ctx, book, node) {
  const agreed = await confirmAction({
    title: `下架「${book.title}」？`,
    text: '下架後，居民無法再從圖書館找到這份資料。既有閱讀進度會保留。',
    action: '確認下架', danger: true,
  });
  if (agreed) await ctx.act(node, () => ctx.api.post(`/library/${encodeURIComponent(book.id)}/archive`), { done: '已下架。' });
}

function progressList(rows, book, names) {
  if (!rows.length) return h('p.small.quiet', null, '還沒有居民閱讀紀錄。');
  return h('details.library-progress', { 'data-focus': `progress-${book.id}` },
    h('summary', null, `居民閱讀進度（${rows.length} 位）`),
    h('ul', null, rows.map(({ resident_id: id, page, at }) => h('li', null,
      names.has(id) ? h('a.link.strong', { href: `#/residents/${encodeURIComponent(id)}` }, names.get(id)) : '居民',
      h('span.num', null, pageLabel(page, book.pages)),
      h('time.quiet', { datetime: at }, formatDate(at))))));
}

function bookCard(ctx, book, rows, names) {
  const reading = book.kind === 'reading';
  const source = sourceOf(book.source);
  return h('li.library-card', { 'data-focus': book.id },
    h('div.library-card-head', null,
      h('span.library-glyph', null, icon(SHELVES[book.kind].icon)),
      h('div', null, h('h3', null, book.title), reading && h('p.small.quiet.num', null, `共 ${book.pages} 頁`))),
    book.description && h('p.soft', null, book.description),
    book.query && h('p.small.soft', null, '建議查詢詞：', h('span.strong', null, book.query)),
    h('div.library-actions', null,
      reading && button('預覽閱讀', { onclick: () => readBook(ctx, book) }),
      source && h('a.link.small', { href: source.href, target: '_blank', rel: 'noopener noreferrer' }, source.hostname, h('span.sr-only', null, '（另開分頁）')),
      !book.builtin && button('下架', { variant: 'quiet', onclick: (node) => archive(ctx, book, node) })),
    reading && progressList(rows, book, names));
}

function draw(ctx, { books, progress, residents }) {
  const rows = Map.groupBy(progress, ({ book_id }) => book_id);
  const names = new Map(residents.map(({ id, name }) => [id, name]));
  return h('div.library.stack', null,
    h('p.soft', null, '居民可以按自己的興趣選讀教材，也可以沿著學習入口找資料。'),
    Object.entries(SHELVES).map(([kind, shelf]) => {
      const reading = kind === 'reading';
      const cards = books.filter((book) => book.kind === kind).map((book) => bookCard(ctx, book, rows.get(book.id) ?? [], names));
      return panel({
        title: shelf.title,
        tools: [button(shelf.add, { icon: 'add', onclick: () => addBook(ctx, shelf, reading) })],
        body: [h('p.small.soft', null, shelf.note), h('ul.library-shelf', null, cards)],
      });
    }));
}

async function load(ctx) {
  const data = await ctx.api.get('/library', { signal: ctx.signal });
  const { residents } = data.progress.length ? await ctx.api.get('/residents/names', { signal: ctx.signal }) : { residents: [] };
  return { ...data, residents };
}

export default {
  id: 'library', route: '/library', title: TITLE, nav: { label: TITLE, icon: 'lesson' }, styles: 'library',
  render(ctx) {
    return pageFrame({ title: TITLE, body: ctx.live({ load: () => load(ctx), draw: (data) => draw(ctx, data) }) });
  },
};
