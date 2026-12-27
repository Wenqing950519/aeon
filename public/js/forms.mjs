// Form fields and form dialogs. Every field has a visible label; errors sit beside the field or above the buttons.
import { button } from './components.mjs';
import { openOverlay, toast } from './overlay.mjs';
import { fill, formatNumber, h } from './ui.mjs';

let serial = 0;

const CHOICES = ['radio', 'checkbox', 'select-one'];

// What is wrong with a field, in the words of this page instead of the browser's.
function problemWith({ validity, type, min, max, minLength }) {
  if (validity.valueMissing) return CHOICES.includes(type) ? '請選一個。' : '請填寫這一欄。';
  if (validity.rangeUnderflow || validity.rangeOverflow) return `請填 ${min} 到 ${max} 之間的數字。`;
  if (validity.badInput || validity.stepMismatch) return '請填整數。';
  return validity.tooShort ? `至少要 ${minLength} 個字。` : '這裡填的內容不能用，請再看一次。';
}

// A problem with one field that only shows when all of them are read together.
export class FieldError extends Error {
  constructor(field, message) {
    super(message);
    this.field = field;
  }
}

const MARKS = ['aria-invalid', 'aria-errormessage'];

// Nobody can be sent to a field that is folded away.
const unfold = (field) => field.closest('details:not([open])')?.setAttribute('open', '');

// Says what went wrong. Whoever comes back to the field it is about hears it again there.
function tellProblem(form, problem, error) {
  fill(problem, error.message);
  const field = error.field && form.elements[error.field];
  if (!field) return;
  problem.id ||= `problem-${serial += 1}`;
  field.setAttribute('aria-invalid', 'true');
  field.setAttribute('aria-errormessage', problem.id);
  unfold(field);
  field.focus();
}

// Spaces alone fill in a field for the browser, but not for anybody else.
const isBlank = (field) => field.required && !field.disabled && field.matches('input[type="text"], textarea') && !field.value.trim();

// Sends what is typed: the button waits meanwhile, and a problem stays on screen until the next try.
export function sendWith(form, { problem, button: send, work, onProblem = () => {} }) {
  speakPlainly(form);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    for (const toggle of form.querySelectorAll('.password [aria-pressed="true"]')) toggle.click(); // Nobody else needs to see it.
    send.disabled = true;
    fill(problem);
    for (const field of form.elements) for (const mark of MARKS) field.removeAttribute(mark);
    try {
      const blank = [...form.elements].find(isBlank);
      if (blank) throw new FieldError(blank.name, '請填寫這一欄。');
      await work(readForm(form));
    } catch (error) {
      send.disabled = false;
      tellProblem(form, problem, error);
      if (document.activeElement === document.body) send.focus(); // a button that was blocked has lost the keyboard
      onProblem(error);
    }
  });
}

// A form that is not in a dialog calls this itself.
export function speakPlainly(form) {
  const clear = () => { for (const field of form.elements) field.setCustomValidity?.(''); };
  form.addEventListener('invalid', ({ target }) => {
    unfold(target); // The browser points at it.
    target.setCustomValidity('');
    if (!target.validity.valid) target.setCustomValidity(problemWith(target));
  }, true);
  form.addEventListener('input', clear);
  form.addEventListener('change', clear);
}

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

// What is typed stays hidden until somebody asks to see it. autocomplete tells a password manager what it is:
// 'current-password' or 'new-password'.
export function passwordField({ name, autocomplete, min, ...rest }) {
  const input = h('input.input', { type: 'password', name, autocomplete, minlength: min, required: true });
  const field = wrap(rest, input);
  const toggle = button('顯示', { variant: 'quiet', small: true, onclick: () => {
    const isShown = input.type === 'text';
    input.type = isShown ? 'password' : 'text';
    toggle.setAttribute('aria-pressed', String(!isShown));
  } });
  toggle.setAttribute('aria-label', `顯示${rest.label}`);
  toggle.setAttribute('aria-pressed', 'false');
  field.append(h('div.password', null, input, toggle));
  return field;
}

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
  return input.closest('.password') ? input.value : input.value.trim();
};

// { name: value }. Numbers become numbers, a switch becomes true or false, a multiple pick becomes a list. Empty optional
// fields and fields that cannot be filled in are left out.
export function readForm(form) {
  const values = {};
  for (const input of form.elements) {
    if (!input.name || input.disabled) continue;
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
  sendWith(form, { problem, button: send, work: async (values) => {
    await onSubmit(values);
    overlay.close();
    if (done) toast(done);
  } });
  form.querySelector('.input')?.focus();
  return overlay;
}
