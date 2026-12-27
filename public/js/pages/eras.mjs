// Batch operations and the older lists kept for experiments.
import { button, emptyState, pageFrame } from '../components.mjs';
import { menuButton, openDrawer, runAction } from '../overlay.mjs';
import { isResearch } from '../space.mjs';
import { fill, h } from '../ui.mjs';
import { addPeople, editEra, exportPeople, extract, newEra } from './era-forms.mjs';

const types = { profiles: '有名字和個性', blank: '只有編號' };
const tally = (people) => `${people.length} 位`;
const selected = (era, state) => era.members.filter(({ id }) => state.ids.has(id));

function roster(ctx, era, state) {
  const choices = [];
  const count = h('strong', { role: 'status' });
  const download = button('存成檔案', { small: true, onclick: () => exportPeople(era, selected(era, state)) });
  const remove = button(era.kind === 'living' ? '退休' : '移出名單', { small: true, onclick: () => extract(ctx, era, selected(era, state), () => { state.ids.clear(); state.close?.(); }) });
  const world = button('放入世界', { small: true, onclick: () => ctx.go('/worlds', { new: 1, era: era.id, picked: selected(era, state).map((p) => p.id).join(',') }) });
  const none = button('都不選', { small: true, variant: 'quiet', onclick: () => { state.ids.clear(); update(); } });
  function update() {
    const total = selected(era, state).length;
    fill(count, total ? `選了 ${total} 位` : `共 ${era.count} 位，請先勾選`);
    download.disabled = !total;
    none.disabled = !total;
    remove.disabled = !total || total > 200;
    world.disabled = !total || total > 144;
    world.title = total > 144 ? '每個世界最多 144 位，請少選幾位。' : '';
    for (const box of choices) box.checked = state.ids.has(box.value);
  }
  const toggle = (id, on) => on ? state.ids.add(id) : state.ids.delete(id);
  const row = (item) => {
    const box = h('input', { type: 'checkbox', value: item.id, 'data-focus': item.id, onchange: () => { toggle(item.id, box.checked); update(); } });
    choices.push(box);
    const text = [item.persona, ...Object.values(item.core ?? {})].filter(Boolean).join(' · ');
    return h('label.era-item', null, box, h('strong', null, item.name), text && h('span.soft.small', null, text));
  };
  const groups = Array.from(Map.groupBy(era.members, (p) => p.batch), ([batch, people]) => {
    const select = button('整批選取', { small: true, onclick: () => {
      const add = people.some(({ id }) => !state.ids.has(id));
      for (const { id } of people) toggle(id, add);
      update();
    } });
    const group = h('details.era-batch', { open: !state.closed.has(batch) },
      h('summary', null, batch, ' · ', tally(people)), select, people.map(row));
    group.addEventListener('toggle', () => {
      if (group.open) state.closed.delete(batch);
      else state.closed.add(batch);
    });
    return group;
  });
  update();
  return h('div.era-library.stack', null,
    groups.length > 0 && h('div.era-tools.row', null, count, world, download, remove, none),
    h('div.scroll.stack', { 'data-scroll': 'members' }, groups.length ? groups :
      emptyState({ title: '名單還是空的', text: '加入居民之後，就能選他們進世界。', action: button(addLabel(era), { variant: 'primary', onclick: () => addPeople(ctx, era) }) })));
}

function openLists(ctx, path, eras, active) {
  return openDrawer({
    title: '切換名單', width: 420,
    body: ({ close }) => h('div.stack', null,
      h('p.soft.small', null, '從實驗用名單選的居民，會以副本進入世界。'),
      eras.map((era) => h('button.era-choice', { type: 'button', 'aria-current': era.id === active.id ? 'true' : null,
        onclick: () => { close(); ctx.go(path, era.kind === 'living' ? {} : { era: era.id }); } },
      h('span', null, h('strong', null, era.kind === 'living' ? '本紀元居民' : era.name),
        types[era.kind] && h('small.soft', null, types[era.kind])), `${era.count} 位`))),
    foot: ({ close }) => button('新增名單', { variant: 'primary', icon: 'add', onclick: () => { close(); newEra(ctx, path); } }),
  });
}

const addLabel = (era) => (era.kind === 'blank' ? '增加空白居民' : '貼上名單');

function library(ctx, path, eras, era, state) {
  return pageFrame({
    title: '實驗用名單', aside: button('切換名單', { small: true, onclick: () => openLists(ctx, path, eras, era) }),
    actions: [button(addLabel(era), { icon: 'add', variant: era.count ? 'primary' : undefined, onclick: () => addPeople(ctx, era) }),
      menuButton('更多', [
        { label: '重新命名', icon: 'edit', run: () => editEra(ctx, path, era) }, { label: '刪除這份名單', icon: 'close', run: () => editEra(ctx, path, era, true) },
      ])],
    body: h('div.era-page.stack', null, h('h2.era-title', null, era.name),
      h('p.soft', null, '選幾位放進世界，進去的是副本。'), roster(ctx, era, state)),
  });
}

export function eraPage(ctx, path, load, draw) {
  const state = { ids: new Set(), closed: new Set() };
  return ctx.live({
    selector: 'div.whole',
    load: async () => {
      const { eras } = await ctx.api.get('/eras');
      const active = eras.find((era) => era.id === ctx.query.era) ?? eras[0];
      if (active.kind === 'living') return { eras, active, data: await load() };
      return { eras, active: (await ctx.api.get(`/eras/${active.id}`)).era };
    },
    draw: ({ eras, active, data }) => {
      if (!data) return library(ctx, path, eras, active, state);
      if (ctx.query.import) {
        ctx.setQuery({ import: null });
        addPeople(ctx, active);
      }
      const controls = [!isResearch && button('貼上名單', { onclick: () => addPeople(ctx, active) }), menuButton('更多', [
        active.count > 0 && { label: '一次選多位', icon: 'resident', run: (node) => runAction(node, () => openBatches(ctx, active, state)) },
        eras.length > 1 && { label: '查看實驗用名單', icon: 'activity', run: () => openLists(ctx, path, eras, active) },
        { label: '新增實驗用的名單', icon: 'add', run: () => newEra(ctx, path) },
      ])].filter(Boolean);
      return draw({ ...data, active, controls });
    },
  });
}

async function openBatches(ctx, { id }, state) {
  const { era } = await ctx.api.get(`/eras/${id}`, { signal: ctx.signal });
  const panel = openDrawer({ title: '一次選多位', width: 720, body: roster(ctx, era, state) });
  state.close = panel.close;
  panel.node.addEventListener('close', () => { delete state.close; });
}
