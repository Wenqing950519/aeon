// A design is reviewed by the server before anything can be created. Going back
// to the text always discards the preview and the decision to publish assignments.
import { button, copyField, notice } from '../components.mjs';
import { designBrief, designExample } from '../design-brief.mjs';
import { saveFile } from '../files.mjs';
import { switchField, textField } from '../forms.mjs';
import { openOverlay } from '../overlay.mjs';
import { fileChoice } from '../text-file.mjs';
import { fill, h } from '../ui.mjs';
import { CONDITION, WORLD_MODE } from '../words.mjs';

function decode(text) {
  const raw = text.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1');
  try {
    const value = JSON.parse(raw);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch { /* Explain invalid files and incomplete chat replies together. */ }
  throw new Error('請依範例貼上完整的設計，移除前後的說明文字，檢查括號與引號。');
}

function editor(eras, issue, next) {
  const field = textField({ name: 'design', label: '世界與任務設計', lines: 8,
    placeholder: '在這裡貼上 AI 的回覆，或選擇設計檔。可只匯入世界或任務。' });
  const text = field.querySelector('textarea');
  const file = h('input', { type: 'file', hidden: true, accept: '.json,application/json' });
  const info = h('span.small.soft', { role: 'status' }, '選擇檔案會替換上方文字。');
  const pick = button('選擇檔案', { onclick: () => file.click() });
  const choices = fileChoice(file, text, {
    next, limit: 2 * 1024 * 1024, issue, hint: info, unreadable: '無法讀取。請選擇小於 2 MB 的文字檔。',
    describe: (selected, guess) => [selected.name, guess && '。這個檔案是用比較舊的中文格式存的，請看一下上方的字對不對。'],
  });
  text.addEventListener('input', () => { fill(issue); fill(info); });
  const sample = button('下載範例', { small: true, onclick: () => saveFile('aeon-design.json', designExample(eras)) });
  const node = h('div.form', null,
    h('div.stack', null, h('div.row-wide', null, h('h2', null, '請 AI 設計'), sample),
      h('p.small.soft', null, '把提示詞連同你想觀察的問題交給 AI。提示詞含各紀元的名稱與人數，沒有居民名單或鑰匙。'),
      copyField(designBrief(eras), { label: '複製設計提示詞' })),
    field, h('div.row', null, file, pick, info), choices);
  return { node, text, pick };
}

function groupRow([era, members]) {
  const label = `${era} ${members.length} 位`;
  const names = members.map(({ name }) => name).join('、');
  if (members.length > 8) return h('details.small', null, h('summary', null, label), h('p', null, names));
  return h('p.small', null, h('strong', null, label, ' · '), names);
}

function catalogLine(item) {
  const category = { shop: '商品', travel: '旅行', cloud: '雲端服務' };
  const info = item.vendor
    ? [item.vendor, item.label, category[item.category], item.base + ' 點', '額外費用 ' + item.fee + ' 點', '庫存 ' + item.stock, item.details]
    : [item.name, item.description, item.price != null && item.price + ' 點', item.source && '資料來源為' + item.source];
  return h('p.prose', null, [item.id, ...info].filter(Boolean).join(' · '));
}

function worldRow(world, templates) {
  const template = templates.find(({ id }) => id === world.template);
  const { people, parallelism, purpose, guidelines, config } = world;
  const groups = Map.groupBy(people, (person) => person.era);
  const pace = template.mode === 'episode' ? '不分回合' : `最多 ${world.max_rounds} 回合 · ${WORLD_MODE[world.mode]}`;
  const fields = template.config.flatMap(({ key, label }) => {
    const value = config[key];
    if (value == null) return [];
    if (key === 'catalog') return [h('strong', null, label), ...value.map(catalogLine)];
    if (key === 'topics') return h('p.prose', null, label, ' · ', value.join('、'));
    if (key === 'discussion') return h('p.prose', null, value ? '可在下一回合看到公開推薦' : '各自作答');
    if (key === 'citation_mode') return h('p.prose', null, value ? '要求引用' : '自願引用');
    if (typeof value === 'object') return Object.entries(value).map(([seat, role]) =>
      h('p.prose', null, people[Number(seat.slice(1)) - 1]?.name, ' · ', role));
    return h('p.prose', null, label, ' · ', value);
  });
  return h('li.design-item', null,
    h('h3', null, world.name, h('span.soft', null, ' · ', template.name)),
    h('p.small.soft', null, `同住 ${people.length} 位 · 同時最多 ${parallelism} 位 · ${pace}`),
    [...groups].map(groupRow),
    h('details.small', null, h('summary', null, '目的、守則與設定'),
      world.research && h('p', null, CONDITION[world.research.condition], world.research.learning ? ' · 允許副本學習' : ' · 不允許副本學習'),
      world.freeze_memory && h('p', null, '凍結記憶'),
      h('p', null, '起始數字 · ', world.seed ?? '由紀元選擇'),
      h('p.prose', null, '目的 · ', purpose), guidelines && h('p.prose', null, '守則 · ', guidelines), fields));
}

function taskRow({ title, brief, deliverable, resident }) {
  return h('li.design-item', null,
    h('h3', null, title, h('span.soft', null, ' · ', resident ? '本紀元 ／ ' + resident : '不指定居民')),
    h('p.prose.small', null, brief), h('p.prose.small.soft', null, '要交回什麼 · ', deliverable));
}

function review({ worlds, tasks }, templates, consent) {
  return [
    worlds.length > 0 && h('section', null, h('h2', null, `${worlds.length} 個世界 · 草稿`),
      h('p.small.soft', null, '只用研究副本，不寫回本人。請到世界頁按「開始」。'),
      h('ol', null, worlds.map((world) => worldRow(world, templates)))),
    tasks.length > 0 && h('section', null, h('h2', null, `${tasks.length} 件交辦任務`),
      h('ol', null, tasks.map(taskRow))),
    consent,
  ];
}

function openDesigns(ctx, eras, templates) {
  const issue = h('p.field-error', { role: 'alert' });
  const reviewButton = button('預覽匯入', { variant: 'primary', onclick: preview });
  const { node, text, pick } = editor(eras, issue, () => reviewButton);
  const body = h('div.design-import.stack');
  const actions = h('div.row');
  const overlay = openOverlay({ title: '批次匯入', body, foot: [issue, actions], width: 690 });
  function screen(content, ...buttons) {
    fill(issue);
    fill(body, content);
    fill(actions, buttons);
    body.parentElement.scrollTop = 0;
  }
  function done({ worlds, tasks, repeated }) {
    const go = (label, path) => button(label, { onclick: () => { overlay.close(); ctx.go(path); } });
    screen([h('h2', null, repeated ? '這批設計已匯入，沒有重複新增。' : '匯入完成'),
      worlds.length > 0 && h('p', null, `${worlds.length} 個世界 · `, worlds.map(({ name }) => name).join('、')),
      tasks.length > 0 && h('p', null, `${tasks.length} 件任務 · `, tasks.map(({ title }) => title).join('、'))],
    worlds.length > 0 && go('查看世界', '/worlds'), tasks.length > 0 && go('查看任務', '/tasks'));
    ctx.refresh();
  }
  function confirm(design, result) {
    const publish = result.tasks.length > 0;
    const back = button('返回修改', { onclick: edit });
    if (result.repeated) return screen(notice({ text: '這批設計已匯入，沒有重複新增。如需再建一批，請修改世界名稱或任務標題。' }), back, button('完成', { onclick: overlay.close }));
    const commit = async () => {
      fill(issue);
      send.disabled = back.disabled = true;
      if (publish) consent.inert = true;
      try {
        done(await ctx.api.post('/designs/import', { design, preview: result.preview, ...(publish && { publish_tasks: true }) }));
      } catch (error) {
        fill(issue, error.message);
        send.disabled = back.disabled = false;
        if (publish) consent.inert = false;
      }
    };
    const send = button(publish ? '確認匯入並交辦' : '確認匯入', { variant: 'primary', disabled: publish, onclick: commit });
    const consent = publish && switchField({ name: 'publish', label: '立即交辦任務',
      help: '已連線的 AI 可立即領取，可能使用雲端額度。任務不會等世界開始。', onChange: (enabled) => { send.disabled = !enabled; } });
    screen(review(result, templates, consent), back, send);
  }
  async function preview(buttonNode) {
    if (text.disabled) return;
    fill(issue);
    text.disabled = pick.disabled = buttonNode.disabled = true;
    try {
      const design = decode(text.value);
      confirm(design, await ctx.api.post('/designs/preview', design));
    } catch (error) { fill(issue, error.message); }
    finally { text.disabled = pick.disabled = buttonNode.disabled = false; }
  }
  function edit() {
    screen([node, notice({ text: '預覽不會建立世界或交辦任務。確認後只會新增，保留既有資料。' })],
      button('取消', { onclick: overlay.close }), reviewButton);
  }
  edit();
}

export const designButton = (ctx) => button('批次匯入', {
  icon: 'upload',
  onclick: (node) => ctx.act(node, async () => {
    const [{ eras }, { templates }] = await Promise.all([ctx.api.get('/eras'), ctx.api.get('/templates')]);
    if (!ctx.signal.aborted) openDesigns(ctx, eras, templates);
  }),
});
