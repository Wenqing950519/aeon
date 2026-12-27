import { button } from '../components.mjs';
import { FieldError, pickField, switchField, textField } from '../forms.mjs';
import { fill, h } from '../ui.mjs';

const TEXT = {
  add: '增加一組', remove: '移除這組', name: '組名', reading: '提供教材', all: '整批選取', none: '清除這批',
  group: (id) => '第 ' + id + ' 組', chosen: (count) => '已選 ' + count + ' 位',
  needsMember: (name) => '請為「' + name + '」選擇居民。', needReading: '請選擇至少一組提供教材，或將固定教材改為不提供。',
  repeated: '混居時每位居民只能出現一次。請取消重複的勾選。',
};

// Every era has its own bulk selection. The order of the checkboxes also fixes the order
// of matched pairs across isolated groups, regardless of the order people were clicked.
function roster({ name, members }, field, onChange, open) {
  const list = pickField({ name: field, label: name, multiple: true, options: members.map((row) => ({ value: row.id, content: row.name })) });
  list.querySelector('.field-label').classList.add('sr-only');
  const boxes = [...list.querySelectorAll('input')];
  const title = h('summary');
  const toggle = button(TEXT.all, { small: true, onclick: () => {
    const select = !boxes.every((box) => box.checked);
    for (const box of boxes) box.checked = select;
    changed();
  } });
  function update() {
    const count = boxes.filter((box) => box.checked).length;
    fill(title, name, ' · ', count, ' / ', boxes.length);
    fill(toggle, count === boxes.length ? TEXT.none : TEXT.all);
  }
  function changed() {
    update();
    onChange();
  }
  for (const box of boxes) box.addEventListener('change', changed);
  update();
  return { node: h('details.era-batch', { open }, title, toggle, list), boxes };
}

export function groupFields(eras, onChange) {
  const list = h('div.form');
  const active = new Map();
  let next = 0;
  let hasReading = false;
  const chosen = (group) => group.boxes.filter((box) => box.checked).map((box) => box.value);
  const update = () => onChange(new Set([...active.values()].flatMap(chosen)));
  const add = button(TEXT.add, { icon: 'add', small: true, onclick: () => append().focus() });

  function append() {
    const id = ++next;
    const name = textField({ name: 'group' + id, value: TEXT.group(id), label: TEXT.name, max: 60 });
    const reading = switchField({ name: 'reading' + id, checked: id === 1, label: TEXT.reading });
    reading.hidden = !hasReading;
    const title = h('strong', null, TEXT.chosen(0));
    const remove = () => { node.remove(); active.delete(id); update(); add.focus(); };
    function changed() {
      fill(title, TEXT.chosen(chosen(active.get(id)).length));
      update();
    }
    const batches = eras.map((era, i) => roster(era, 'members' + id, changed, i === 0));
    const node = h('section.stack.experiment-group', null,
      h('div.row-wide', null, title, id > 2 && button(TEXT.remove, { small: true, onclick: remove })),
      name, reading, batches.map((batch) => batch.node));
    active.set(id, { boxes: batches.flatMap((batch) => batch.boxes), reading });
    list.append(node);
    return name.querySelector('input');
  }
  append();
  append();

  function setReading(available) {
    hasReading = available;
    for (const { reading } of active.values()) reading.hidden = !available;
  }

  function read(values) {
    const groups = [...active.keys()].map((id) => {
      const residents = values['members' + id] ?? [];
      const name = values['group' + id];
      if (!residents.length) throw new FieldError('group' + id, TEXT.needsMember(name));
      return { name, residents, exposed: Boolean(values.corpus_id && values['reading' + id]) };
    });
    if (values.corpus_id && !groups.some((group) => group.exposed)) throw new FieldError('corpus_id', TEXT.needReading);
    const ids = groups.flatMap((group) => group.residents);
    if (values.design === 'mixed' && new Set(ids).size !== ids.length) throw new Error(TEXT.repeated);
    return groups;
  }
  return { node: [list, h('div.row', null, add)], setReading, read };
}
