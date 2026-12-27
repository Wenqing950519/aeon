// Developer page, not in the navigation: every component and chart, in both themes, with made-up sample values.
import { avatar, avatarGroup, button, choice, copyField, emptyState, entity, errorState, facts, iconButton, loading, mark, markOnly, notice, pageFrame, panel, person, RESIDENT_COLORS, rows, table, tabs, tile, tiles } from '../components.mjs';
import { numberField, openForm, pickField, selectField, switchField, textField } from '../forms.mjs';
import { ICON_NAMES, icon } from '../icons.mjs';
import { confirmAction, openDrawer, toast } from '../overlay.mjs';
import { h, timeAgo } from '../ui.mjs';
import { CONNECTION_STATE, ROUND_STATUS, SEVERITY, TASK_STATUS, WORLD_STATUS } from '../words.mjs';
import { kitCharts, kitFigures } from './kit-charts.mjs';
import { whoComes } from './who-comes.mjs';

const PEOPLE = ['林潮', '米洛', '阿岑', '蘇晴', '老周', '小滿', '高遠', '白露'].map((name, index) => ({ id: name, name, color: RESIDENT_COLORS[index].value, decisions: [6, 5, 3, 0, 8, 4, 2, null][index] }));
const LONG = '這位居民寫了一段很長的心得，用來確認文字太長的時候會乾淨地截斷，而不是把旁邊的按鈕擠出畫面外。';

const section = (title, ...content) => h('section.kit-section', null, h('h2', null, title), h('div.kit-items', null, content));

const formFields = () => [
  textField({ name: 'name', label: '名字', placeholder: '例如：林潮', max: 40 }),
  textField({ name: 'persona', label: '個性', help: '這位居民是誰、怎麼說話、在意什麼。', lines: 3 }),
  numberField({ name: 'rounds', label: '最多幾回合', value: 10, min: 1, max: 1000 }),
  selectField({ name: 'template', label: '範本', options: [{ value: 'a', label: '港口市集' }, { value: 'b', label: '自由世界' }] }),
  switchField({ name: 'auto', label: '交齊就自動開始下一回合', help: '關掉的話，每回合都由你按。', checked: true }),
  pickField({ name: 'residents', label: '誰要參加', multiple: true, value: ['林潮'], options: PEOPLE.slice(0, 3).map((resident) => ({ value: resident.name, content: person(resident) })) }),
];

const basics = () => [
  section('按鈕',
    button('開一個世界', { icon: 'add', variant: 'primary' }), button('看詳細'), button('取消', { variant: 'quiet' }), button('結束這個世界', { variant: 'danger' }),
    button('不能按', { disabled: true }), button('小按鈕', { small: true }), iconButton('edit', '修改', { onclick: () => toast('已儲存。') })),
  section('狀態', ...[WORLD_STATUS, ROUND_STATUS, TASK_STATUS, CONNECTION_STATE, SEVERITY].map((group) => h('div.row.kit-row', null, Object.values(group).map(mark))), h('div.row', null, Object.values(SEVERITY).map(markOnly))),
  section('居民與對象', avatarGroup(PEOPLE), ...PEOPLE.map((resident) => avatar(resident)), avatar(PEOPLE[0], { size: 'l' }), avatar(PEOPLE[1], { size: 'xl' }), avatar(PEOPLE[2], { size: 'l', away: true }), person(PEOPLE[3]),
    ...['resident', 'world', 'task', 'lesson', 'alert', 'key', 'connect'].map(entity)),
  section('圖示', ...ICON_NAMES.map((name) => h('span.kit-icon', { title: name }, icon(name), h('span.tiny.quiet', null, name)))),
];

// Who will do what waits, in each of its states.
function helpers() {
  const seen = new Date(Date.now() - 5 * 86_400_000).toISOString();
  const shown = [['here'], ['regular'], ['away'], ['recent'], ['away', 'new'], ['new'], []].map((states, index) => ({
    total: states.length, full: index === 2,
    named: states.map((state) => ({ key_id: state, label: '我的 AI', state, last_seen: state === 'away' ? seen : null, every: state === 'regular' ? 5 : null })),
  }));
  return shown.map((one) => whoComes(one, { words: LONG, invite: '#/kit', others: [button('用聊天 AI 貼一次', { small: true })] }));
}

const messages = () => [
  section('誰會來做', helpers()),
  section('訊息', notice({ text: '代碼只會顯示這一次。' }), notice({ tone: 'amber', text: '這個世界暫停中。', action: button('恢復', { small: true }) }), notice({ tone: 'red', text: '有居民想看別人的任務。' }), copyField('base_example_key_for_layout_only', { what: '代碼' })),
  section('彈出的畫面',
    button('對話框', { onclick: () => openForm({ title: '加一位居民', fields: formFields(), action: '加入', done: '居民加入了。', onSubmit: async () => {} }) }),
    button('抽屜', { onclick: () => openDrawer({ title: '任務內容', body: h('p.prose', null, LONG) }) }),
    button('確認', { onclick: async () => toast(await confirmAction({ title: '要結束這個世界嗎？', text: '結束後不能再開新的回合，紀錄會留著。', action: '結束世界', danger: true }) ? '世界結束了。' : '沒有變更。') }),
    button('失敗訊息', { onclick: () => toast('連不上紀元。', { tone: 'red' }) })),
  section('空白、錯誤、載入', emptyState({ title: '還沒有世界', text: '挑一個範本就能開始。', action: button('開一個世界', { variant: 'primary' }) }), errorState(new Error('找不到這個世界。'), () => toast('重試中。')), loading()),
];

const lists = () => [
  section('表格', table({
    label: '居民', rows: PEOPLE, onOpen: ({ name }) => toast(name), isSelected: ({ name }) => name === '米洛',
    columns: [{ label: '居民', cell: (row) => person(row) }, { label: '決定', bar: (row) => row.decisions, tone: 'resident' }, { label: '最近一次', cell: () => timeAgo(new Date(Date.now() - 7_200_000).toISOString()) }],
  })),
  section('清單與分頁', tabs({
    label: '分頁示範',
    items: [
      { id: 'list', label: '清單', count: 2, draw: () => rows([[avatar(PEOPLE[0]), h('span.grow.clip', null, LONG), button('審核', { small: true })], [avatar(PEOPLE[1]), h('span.grow', null, '短的一行')]].map((cells) => h('li', null, cells))) },
      { id: 'facts', label: '資料', draw: () => facts([['範本', '港口市集'], ['建立時間', timeAgo(new Date().toISOString())], ['模型', null]]) },
    ],
  })),
  section('篩選', choice({ label: '範圍', value: 'all', options: [{ value: 'all', label: '全部' }, { value: 'open', label: '等待' }, { value: 'done', label: '完成' }], onChange: (value) => toast(value) })),
  section('表單', h('form.form', null, formFields())),
];

const column = (theme) => h('div.kit-theme', { 'data-theme': theme },
  tiles(tile({ label: '居民', about: 'resident', value: 8, unit: '位', note: '做過的決定', chart: kitFigures.mini(PEOPLE) }), tile({ label: '任務', about: 'task', value: 12, unit: '件待做', chart: kitFigures.segments() }), tile({ label: '模型', about: 'connect', value: null })),
  panel({ title: '圖表', body: kitCharts(PEOPLE) }), basics(), messages(), lists());

export default {
  id: 'kit',
  route: '/kit',
  title: '元件總表',
  styles: 'kit',
  render: () => pageFrame({ title: '元件總表', body: h('div.kit', null, column('light'), column('dark')) }),
};
