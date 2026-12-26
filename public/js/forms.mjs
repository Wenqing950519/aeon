// Form fields and form dialogs. Every field has a visible label; errors sit beside the field or above the buttons.
import { button } from './components.mjs';
import { openOverlay, toast } from './overlay.mjs';
import { fill, formatNumber, h } from './ui.mjs';

let serial = 0;

function wrap({ label, help, optional }, input) {
  const id = `field-${serial += 1}`;
  input.id = id;
  if (help) input.setAttribute('aria-describedby', `${id}-help`);
  return h('div.field', null,
    h('label', { for: id }, label, optional && h('span.optional', null, '選填')),
    help && h('p.field-help', { id: `${id}-help` }, help),
    input);
}

// Shared options for every field: name, label, help, optional, value.
export function textField({ name, value, placeholder, max, lines, optional, ...rest }) {
  const props = { name, placeholder, maxlength: max, required: !optional, value, autocomplete: 'off' };
  return wrap({ ...rest, optional }, lines ? h('textarea.input', { ...props, rows: lines }) : h('input.input', { ...props, type: 'text' }));
}

// What is typed is never shown. autocomplete tells a password manager what it is: 'current-password' or 'new-password'.
export const passwordField = ({ name, autocomplete, min, ...rest }) => wrap(rest, h('input.input', { type: 'password', name, autocomplete, minlength: min, required: true }));

// A long text field that shows how much of its limit is used. Needs max.
export function countedField(options) {
  const field = textField(options);
  const input = field.querySelector('.input');
  const count = h('p.field-count.num');
  const show = () => {
    fill(count, `${formatNumber(input.value.length)} / ${formatNumber(options.max)} 字`);
    count.classList.toggle('is-near', input.value.length > options.max * 0.9);
  };
  input.addEventListener('input', show);
  show();
  field.append(count);
  return field;
}

export function numberField({ name, value, min, max, optional, ...rest }) {
  return wrap({ ...rest, optional }, h('input.input', { name, type: 'number', min, max, step: 1, required: !optional, value }));
}

// options: [{ value, label }]
export function selectField({ name, options, value, optional, ...rest }) {
  const node = h('select.input', { name, required: !optional }, options.map((option) => h('option', { value: option.value }, option.label)));
  if (value != null) node.value = value;
  return wrap({ ...rest, optional }, node);
}

// The label says what happens when it is on.
export function switchField({ name, label, help, checked = false, onChange }) {
  return h('label.switch', null,
    h('input', { type: 'checkbox', role: 'switch', name, checked, onchange: onChange && ((event) => onChange(event.target.checked)) }),
    h('span', null, label, help && h('p.field-help', null, help)));
}

// Large options with room for a picture or a sentence. multiple allows several. options: [{ value, content, disabled }]
export function pickField({ name, label, help, options, value = [], multiple = false }) {
  const chosen = [value].flat();
  return h('div.field', { role: 'group', 'aria-label': label },
    h('span.field-label', null, label), help && h('p.field-help', null, help),
    h('div.pick', null, options.map((option) => h('label', null,
      h('input', { type: multiple ? 'checkbox' : 'radio', name, value: option.value, checked: chosen.includes(option.value), disabled: option.disabled, required: !multiple }), option.content))));
}

const readInput = (input) => {
  if (input.type === 'number') return input.value === '' ? null : Number(input.value);
  return input.type === 'password' ? input.value : input.value.trim();
};

// { name: value }. Numbers become numbers, a switch becomes true or false, a multiple pick becomes a list, empty optional fields are left out.
export function readForm(form) {
  const values = {};
  for (const input of form.elements) {
    if (!input.name) continue;
    if (input.getAttribute('role') === 'switch') values[input.name] = input.checked;
    else if (input.type === 'checkbox') values[input.name] = [...(values[input.name] ?? []), ...(input.checked ? [input.value] : [])];
    else if (input.type !== 'radio' || input.checked) values[input.name] = readInput(input);
  }
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== '' && value !== null));
}

// A dialog or drawer with a form. It closes when onSubmit(values) resolves; an error keeps it open and shows the message.
export function openForm({ title, fields, action, danger = false, done, kind = 'dialog', width, onSubmit }) {
  const problem = h('p.field-error', { role: 'alert' });
  const form = h('form.form', { id: `form-${serial += 1}` }, fields);
  const send = button(action, { variant: danger ? 'danger' : 'primary', type: 'submit', form: form.id });
  const overlay = openOverlay({ kind, title, width, body: form, foot: ({ close }) => [problem, button('取消', { onclick: close }), send] });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    send.disabled = true;
    fill(problem);
    try {
      await onSubmit(readForm(form));
      overlay.close();
      if (done) toast(done);
    } catch (error) {
      fill(problem, error.message);
      send.disabled = false;
    }
  });
  form.querySelector('.input')?.focus();
  return overlay;
}
