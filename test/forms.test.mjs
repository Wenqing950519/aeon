// Forms: what is read when one is sent, and where somebody is taken who left something out.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { smallPage } from './small-page.mjs';

const page = smallPage();
const { FieldError, openForm, textField } = await import('../public/js/forms.mjs');
const { h } = await import('../public/js/ui.mjs');

test('a field that is switched off is not read, and one that is folded away opens when something is wrong with it', async () => {
  const unused = textField({ name: 'unused', label: '用不到的', value: '以前填的' });
  unused.querySelector('input').disabled = true;
  const folded = h('details', null, h('summary', null, '更多'), textField({ name: 'note', label: '備註' }));
  const sent = [];
  openForm({ title: '試填', action: '送出', fields: [textField({ name: 'name', label: '名字', value: ' 阿潮 ' }), unused, folded], async onSubmit(values) {
    sent.push(values);
    if (!values.note) throw new FieldError('note', '請寫一句備註。');
  } });
  const note = folded.querySelector('input');
  const send = async () => {
    page.querySelectorAll('button').find((button) => button.textContent === '送出').click();
    await new Promise(setImmediate);
  };
  await send();
  assert.equal(page.querySelector('[role="alert"]').textContent, '請寫一句備註。');
  assert.deepEqual([folded.open, page.activeElement === note, note.getAttribute('aria-invalid')], [true, true, 'true']);
  note.value = '好';
  await send();
  assert.deepEqual(sent, [{ name: '阿潮' }, { name: '阿潮', note: '好' }]);
  assert.equal(page.querySelector('dialog'), null);
});
