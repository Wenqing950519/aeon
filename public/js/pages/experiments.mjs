import { button, pageFrame, panel } from '../components.mjs';
import { formatDate, h } from '../ui.mjs';
import { freezeButton, viewCorpus } from './experiment-corpus.mjs';
import { createButton, DESIGN } from './experiment-form.mjs';
import { reportPage } from './experiment-report.mjs';

const TEXT = {
  title: '分組實驗', back: '實驗室', corpus: '已固定的教材', studies: '實驗與結果',
  about: '隔離對照比較各組各自做的決定。混居互動讓居民彼此交流，觀察一組的說法會不會影響另一組。',
  noStudies: '按「建立實驗」，選擇世界範本和參加的居民。先建好草稿，確認後再開始。',
  noCorpus: '先把文章或圖書館裡的教材保存下來，就能讓不同組別在不同時間看到同一份內容。',
  view: '查看實驗',
};

function experimentLine(experiment, names) {
  const path = '#/experiments/' + experiment.id;
  const running = experiment.worlds.filter(({ status }) => status === 'running').length;
  return h('li.experiment-line', null,
    h('div.stack-tight', null, h('a.link.strong', { href: path }, experiment.name),
      h('p.small.soft', null, DESIGN[experiment.design], ' · ', names.get(experiment.template), ' · ',
        experiment.groups.length, ' 組 · ', experiment.worlds.length, ' 個世界', running > 0 && '，' + running + ' 個進行中'),
      h('p.tiny.quiet', null, formatDate(experiment.created_at))),
    button(TEXT.view, { small: true, href: path }));
}

function readingLine(ctx, corpus) {
  return h('li.experiment-line', null,
    h('div.stack-tight', null, h('strong', null, corpus.name),
      h('p.small.soft', null, corpus.books.length, ' 篇 · ', corpus.pages, ' 頁 · ', formatDate(corpus.created_at))),
    viewCorpus(ctx, corpus.id));
}

function indexPage(ctx, [{ experiments }, { corpora }, { templates }]) {
  const names = new Map(templates.map(({ id, name }) => [id, name]));
  return pageFrame({
    title: TEXT.title, crumb: { label: TEXT.back, href: '#/lab' },
    actions: [freezeButton(ctx), createButton(ctx, corpora)],
    body: h('div.experiments.stack', null, h('p.soft', null, TEXT.about),
      panel({ title: TEXT.studies, body: experiments.length
        ? h('ul', null, experiments.map((item) => experimentLine(item, names))) : h('p.soft', null, TEXT.noStudies) }),
      panel({ title: TEXT.corpus, body: corpora.length
        ? h('ul', null, corpora.map((item) => readingLine(ctx, item))) : h('p.soft', null, TEXT.noCorpus) })),
  });
}

export default {
  id: 'experiments', parent: 'lab', route: '/experiments', also: ['/experiments/:id'],
  title: TEXT.title, styles: 'experiments',
  render(ctx) {
    const { id } = ctx.params;
    return ctx.live({
      selector: 'div.whole',
      load: () => id ? ctx.api.get('/experiments/' + encodeURIComponent(id), { signal: ctx.signal })
        : Promise.all(['/experiments', '/corpora', '/templates'].map((path) => ctx.api.get(path, { signal: ctx.signal }))),
      draw: (data) => id ? reportPage(ctx, data) : indexPage(ctx, data),
    });
  },
};
