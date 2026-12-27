// Only the directory is shared across spaces. Switching always loads a fresh dashboard.
import { api } from './api.mjs';
import { button, emptyState, errorState, loading } from './components.mjs';
import { openForm, textField } from './forms.mjs';
import { icon } from './icons.mjs';
import { openOverlay, runAction } from './overlay.mjs';
import { isResearch, spaceHome, spaceId } from './space.mjs';
import { fill, h } from './ui.mjs';

const ADD = '新增紀元';
const MANAGE = '切換紀元';
const RETRY = '讀不到紀元清單，請確認連線後再試一次。';
const back = () => isResearch && button('回到紀元一', { href: spaceHome('daily') });
const nameField = (value) => textField({ name: 'name', label: '紀元名稱', value, max: 40, placeholder: '例如：山城交通研究' });

let changes;
async function edit(id, values) {
  const { space } = await api.patch(`/spaces/${encodeURIComponent(id)}`, values);
  changes.postMessage(id);
  return space;
}

function createSpace() {
  openForm({
    title: '新增研究紀元', action: '建立並切換',
    fields: [h('p.soft', null, '每個研究紀元都有自己的居民、世界、任務和活動紀錄。建立後會切換到空白的首頁。'), nameField()],
    onSubmit: async (values) => {
      const { space } = await api.post('/spaces', values);
      location.href = spaceHome(space.id);
    },
  });
}

function changeName(space, update) {
  openForm({
    title: `為「${space.name}」改名`, action: '儲存名稱', fields: [nameField(space.name)],
    onSubmit: async (values) => update(await edit(space.id, values)),
  });
}

function archive(space, update) {
  const here = space.id === spaceId;
  openForm({
    title: `封存「${space.name}」？`, action: '確認封存',
    fields: [h('p', null, '所有資料都會保留，恢復後才能繼續使用。其他紀元不受影響。', here && '封存後會回到紀元一。')],
    onSubmit: async () => {
      const next = await edit(space.id, { archived: true });
      if (here) location.replace(spaceHome('daily'));
      else update(next);
    },
  });
}

function restore(space, update) {
  return button('恢復', { onclick: (node) => runAction(node, async () => {
    const next = await edit(space.id, { archived: false });
    if (space.id === spaceId) location.reload();
    else update(next);
  }) });
}

function row(space, update) {
  const { id, name, archived } = space;
  const here = id === spaceId;
  const daily = id === 'daily';
  const state = archived ? '已封存' : here ? '目前使用' : daily ? '固定保留' : '研究紀元';
  const label = [h('strong', null, name), h('span.soft.small', null, state)];
  return h('li.space-row', { 'data-focus': id, 'aria-current': here ? 'true' : null },
    archived || here ? h('div.space-name', null, label) : h('a.space-name', { href: spaceHome(id) }, label),
    !daily && (archived ? restore(space, update) : [
      button('改名', { variant: 'quiet', onclick: () => changeName(space, update) }),
      button('封存', { variant: 'quiet', onclick: () => archive(space, update) }),
    ]));
}

async function directory() {
  const { spaces, current } = await api.get('/spaces');
  if (current !== spaceId || !Array.isArray(spaces)) throw new Error('無法確認目前的紀元，請重新整理後再試一次。');
  return { spaces, selected: spaces.find(({ id }) => id === current) };
}

function blocked(selected, error) {
  const title = error ? '無法確認目前的紀元' : selected ? `「${selected.name}」已封存` : '找不到這個紀元';
  const text = error ? (error.code === 'unreachable' ? RETRY : error.message) : selected && '恢復後就能繼續使用。';
  const action = h('div.row', null, back(), selected ? restore(selected) : button('再試一次', { onclick: () => location.reload() }));
  return h('main.space-blocked', null, emptyState({ title, text, action, isAlone: true }));
}

export function createSpacePicker(onName) {
  const label = h('span.clip');
  const picker = h('button.btn.space-current', { type: 'button', 'aria-haspopup': 'dialog', onclick: open },
    isResearch ? h('span.study-label', null, h('span.quiet.tiny', null, '研究紀元'), label) : label, icon('forward'));
  const node = h('div.space-tools', null, picker, button(ADD, { icon: 'add', variant: 'quiet', onclick: createSpace }));
  let name;

  // Other tabs announce a change, never a switch. Only the server can supply the new name.
  changes = new BroadcastChannel('aeon-spaces');
  changes.addEventListener('message', async ({ data }) => {
    if (data !== spaceId || !node.isConnected) return;
    try {
      const { selected } = await directory();
      if (!selected || selected.archived) location.reload();
      else select(selected);
    } catch (error) {
      if (!error.code) throw error;
    }
  });

  function select(space) {
    name = space.name;
    picker.title = name;
    picker.setAttribute('aria-label', `切換紀元，目前是${isResearch ? '研究紀元 ' : ''}${name}`);
    fill(label, name);
    onName(name);
  }

  async function open() {
    const body = h('div.stack', null, loading());
    openOverlay({ title: MANAGE, width: 520, body, foot: button('新增研究紀元', { icon: 'add', onclick: createSpace }) });
    async function read() {
      try {
        const { spaces, selected } = await directory();
        if (!selected || selected.archived) return location.reload();
        select(selected);
        const list = h('ul.space-list');
        const draw = () => fill(list, spaces.map((space) => row(space, update)));
        function update(next) {
          spaces[spaces.findIndex(({ id }) => id === next.id)] = next;
          if (next.id === spaceId) select(next);
          draw();
        }
        draw();
        fill(body, h('p.soft', null, '選擇紀元後，整個畫面會切換到該紀元的首頁。'), list);
      } catch (error) {
        fill(body, errorState(error.code === 'unreachable' ? { message: RETRY } : error, read), back());
      }
    }
    await read();
  }

  async function start() {
    try {
      const { selected } = await directory();
      if (!selected || selected.archived) return blocked(selected);
      select(selected);
    } catch (error) {
      return blocked(null, error);
    }
  }

  return { node, start, get name() { return name; } };
}
