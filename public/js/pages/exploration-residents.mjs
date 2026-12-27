import { button } from '../components.mjs';
import { fill, h } from '../ui.mjs';
import { LIFE_STATUS } from '../words.mjs';
import { lifeSelection } from './life-controls.mjs';

function instructionRow(box, resident, value, openEditor) {
  const { name, status, demo } = resident;
  const text = h('textarea.input', { hidden: true, rows: 3, maxlength: 1000, value,
    'aria-label': `${name}的自訂指示`, placeholder: '留空由居民自行探索' });
  const toggle = button('自訂指示', { small: true, onclick: () => openEditor(expand, text.hidden) });
  const expand = (shown) => {
    text.hidden = !shown;
    toggle.setAttribute('aria-expanded', String(shown));
    if (shown) text.focus();
  };
  const mark = () => {
    const label = text.value.trim() ? '自訂指示（已填）' : '自訂指示';
    fill(toggle, label);
    toggle.setAttribute('aria-label', `${label} · ${name}`);
  };
  const refresh = () => {
    toggle.disabled = !box.checked;
    if (!box.checked) expand(false);
  };
  const label = box.closest('label');
  fill(label.querySelector('.small.soft'), demo && '示範 · ', LIFE_STATUS[status].label);
  const row = h('div.explore-resident', null, label, toggle, text);
  text.addEventListener('input', mark);
  expand(false);
  mark();
  refresh();
  return { box, text, refresh, row };
}

export function explorationResidents(rows, previous) {
  const chosen = new Set(previous.resident_ids ?? rows.slice(0, 200).map((row) => row.resident_id));
  const picks = lifeSelection(rows);
  let activeEditor;
  const openEditor = (expand, shown) => {
    activeEditor?.(false);
    activeEditor = shown ? expand : null;
    if (activeEditor) activeEditor(true);
  };
  const list = picks.querySelector('.pick');
  const entries = Array.from(list.querySelectorAll('input'), (box, i) => {
    box.name = 'resident_ids';
    box.checked = chosen.has(box.value);
    return instructionRow(box, rows[i], previous.instructions?.[box.value], openEditor);
  });
  list.replaceChildren(...entries.map(({ row }) => row));
  picks.addEventListener('input', (event) => {
    if (event.target.name === 'resident_ids') entries.forEach(({ refresh }) => refresh());
  });
  entries[0]?.box.dispatchEvent(new Event('change', { bubbles: true }));
  const available = entries.filter(({ box }) => box.checked).length;
  return {
    node: h('details.explore-residents', null, h('summary', null, '選居民與自訂指示'),
      h('div.stack', null,
        available < chosen.size && h('p.small.soft', null, `其中 ${chosen.size - available} 位已不在本紀元的居民名單。`),
        h('p.field-help', null, '勾選居民後可各自填入自訂指示，最多 1,000 字。留空由居民自行探索。'), picks)),
    instructions: () => Object.fromEntries(entries.filter(({ box }) => box.checked)
      .map(({ box, text }) => [box.value, text.value.trim()]).filter(([, value]) => value)),
  };
}
