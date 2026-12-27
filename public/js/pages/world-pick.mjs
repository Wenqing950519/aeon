// Who takes part in a new world: everybody by era, with a way to take a whole list at once.
import { button, person } from '../components.mjs';
import { pickField, readForm } from '../forms.mjs';
import { fill, h } from '../ui.mjs';

const TEXT = {
  title: '誰參加', all: '全選', fill: '補滿剩餘座位', none: '全部清除',
  auto: '自動選擇', clear: '清除這批', of: (name, count, all) => `${name} · ${count} / ${all} 位`,
};

// currentMax(values): how many fit into the template that is picked. tools: more buttons beside the title.
export function pickPeople({ eras, people, first, help, currentMax, tools }) {
  function choose(boxes, checked) {
    const values = readForm(boxes[0].form);
    let left = currentMax(values) - values.residents.length;
    for (const box of boxes) {
      if (!checked) box.checked = false;
      else if (!box.checked && left > 0) {
        box.checked = true;
        left--;
      }
    }
    boxes[0].dispatchEvent(new Event('change', { bubbles: true }));
  }

  function group(era) {
    const members = people.filter((resident) => resident.era_id === era.id);
    if (!members.length) return null;
    const picks = pickField({ name: 'residents', label: era.name, multiple: true, value: first, options: members.map((resident) => ({ value: resident.id, content: person(resident) })) });
    picks.querySelector('.field-label').classList.add('sr-only');
    const boxes = [...picks.querySelectorAll('input')];
    const all = button(TEXT.auto, { small: true, onclick: () => choose(boxes, !boxes.some((box) => box.checked)) });
    const name = h('summary');
    const node = h('details.era-batch', { open: boxes.some((box) => box.checked) }, name, all, picks);
    const update = () => {
      const count = boxes.filter((box) => box.checked).length;
      fill(name, TEXT.of(era.name, count, boxes.length));
      fill(all, count ? TEXT.clear : TEXT.auto);
    };
    update();
    return { node, update, boxes };
  }

  const groups = eras.map(group).filter(Boolean);
  const boxes = groups.flatMap((one) => one.boxes);
  const all = button(TEXT.all, { small: true, onclick: () => choose(boxes, true) });
  const clear = button(TEXT.none, { small: true, onclick: () => choose(boxes, false) });
  const header = h('div.world-roster-heading.row-wide', null, h('h3', null, TEXT.title), h('div.row', null, tools, people.length > 1 && [all, clear]));
  return {
    node: h('div.pick-people.stack', null, header, help, groups.map(({ node }) => node)),
    refresh(count, max) {
      for (const one of groups) one.update();
      fill(all, people.length <= max ? TEXT.all : TEXT.fill);
      all.disabled = count >= Math.min(max, people.length);
      clear.disabled = !count;
    },
  };
}
