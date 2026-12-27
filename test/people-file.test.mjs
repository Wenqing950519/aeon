// A list of residents picked as a file. However the file was saved, a name comes in whole or not at all.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readTextFile } from '../public/js/text-file.mjs';
import { openBase } from './helpers.mjs';
import { openApp } from './whole-app.mjs';

const BIG5 = [0xA4, 0x70, 0xAB, 0x42, 0x2C, 0xB7, 0x52, 0xAF, 0xBA]; // 「小雨,愛笑」 the way a spreadsheet on a Chinese Windows saves it.
const UTF16 = [0xFF, 0xFE, ...Buffer.from('小雨,愛笑', 'utf16le')];
const BOTH = [0xC4, 0xAC, 0xC3, 0xA3]; // Big5 蘇瓊, UTF-8 Ĭã.
const fileOf = (bytes, name = 'roster.csv') => new File([Uint8Array.from(bytes)], name);
const app = await openApp(); // Before the first test: whatever is opened after one has ended finds the database closed.

test('a file is read the way it was saved, and a guess is called one', async () => {
  assert.deepEqual(await readTextFile(fileOf(BIG5)), { text: '小雨,愛笑', isGuess: true });
  assert.deepEqual(await readTextFile(fileOf(UTF16)), { text: '小雨,愛笑', isGuess: false });
  assert.deepEqual(await readTextFile(fileOf(Buffer.from('\uFEFF小雨,愛笑'))), { text: '小雨,愛笑', isGuess: false });
  assert.deepEqual(await readTextFile(fileOf(Buffer.from('小'))), { text: '小', isGuess: false });
  assert.deepEqual(await readTextFile(fileOf(Buffer.from('Ada'))), { text: 'Ada', isGuess: false });
  assert.deepEqual(await readTextFile(fileOf([0xEF, 0xBB, 0xBF, ...BOTH])), { text: 'Ĭã', isGuess: false });
  assert.deepEqual(await readTextFile(fileOf([0xFE, 0xFF, 0x86, 0x07, 0x74, 0xCA])), { text: '蘇瓊', isGuess: false });
  await assert.rejects(readTextFile(fileOf([0xEF, 0xBB, 0xBF, 0xA4])), 'a broken marked file cannot fall back to another reading');
  await assert.rejects(readTextFile(fileOf([0x89, 0x50, 0x4E, 0x47, 0xFF, 0xFF, 0x00])), 'a picture is no list');
});

async function listForm() {
  await app.open('#/tasks');
  await app.open('#/worlds');
  await app.press('開一個世界');
  await app.press('貼上名單');
  return app.all('dialog').at(-1);
}

async function select(form, file) {
  const input = form.querySelector('input[type="file"]');
  input.files = [file];
  input.dispatchEvent(new Event('change'));
  await app.settled();
}

async function pickList(bytes) {
  const form = await listForm();
  await select(form, fileOf(bytes));
  return form;
}

test('a list from a spreadsheet on a Chinese Windows keeps its names', async () => {
  const form = await pickList(BIG5);
  assert.equal(form.querySelector('[name="text"]').value, '小雨,愛笑');
  assert.match(form.textContent, /比較舊的中文格式.*看一下上面的字對不對/);
  await app.press('下一步：核對');
  await app.press('加入這 1 位');
  assert.deepEqual((await app.base.must('GET', '/api/residents')).residents.map(({ name }) => name), ['小雨']);
});

test('a file that is no text says so, and leaves what was typed', async () => {
  const form = await listForm();
  const area = form.querySelector('[name="text"]');
  area.value = '阿土';
  await select(form, fileOf([0x89, 0x50, 0x4E, 0x47, 0xFF, 0xFF, 0x00]));
  assert.equal(area.value, '阿土');
  assert.match(form.querySelector('.field-error').textContent, /讀不出來/);
});

test('neither reading silently becomes a resident, even when both are valid and the original draft is not empty', async () => {
  const form = await listForm();
  const area = form.querySelector('[name="text"]');
  const next = form.querySelector('[type="submit"]');
  area.value = '原稿';
  await select(form, fileOf(BOTH));
  assert.equal(area.value, '原稿');
  assert.match(form.textContent, /Ĭã.*蘇瓊/s);
  assert.equal(next.disabled, true);
  const count = await app.base.store.count('residents');
  await app.press('下一步：核對');
  assert.equal(await app.base.store.count('residents'), count);
  assert.ok(form.isConnected);
  await app.press('不讀這個檔案');
  assert.equal(area.value, '原稿');
  assert.equal(next.disabled, false);
  await select(form, fileOf(BOTH));
  await app.press('用第二種讀法');
  assert.equal(area.value, '蘇瓊');
  await app.press('下一步：核對');
  await app.press('加入這 1 位');
  assert.equal(await app.base.store.count('residents', { name: '蘇瓊' }), 1);
  assert.equal(await app.base.store.count('residents', { name: 'Ĭã' }), 0);
});

test('a design shows where the readings differ before preview and applies one reading to the entire file', async () => {
  await app.open('#/tasks');
  await app.press('批次匯入');
  const form = app.all('dialog').at(-1);
  const area = form.querySelector('[name="design"]');
  const prefix = '{"tasks":[{"brief":"' + 'a'.repeat(400) + '","title":"';
  const suffix = '"}]}';
  area.value = '原來的設計';
  await select(form, fileOf([...Buffer.from(prefix), ...BOTH, ...Buffer.from(suffix)], 'plan.json'));
  assert.equal(area.value, '原來的設計');
  assert.match(form.textContent, /Ĭã.*蘇瓊/s);
  assert.equal(form.querySelector('.btn-primary').disabled, true);
  await app.press('預覽匯入');
  assert.ok(!app.asked.includes('POST /designs/preview'));
  await app.press('用第一種讀法');
  assert.equal(area.value, prefix + 'Ĭã' + suffix);
  await app.press('預覽匯入');
  assert.match(form.textContent, /Ĭã.*確認匯入並交辦/s);
  await app.press('返回修改');
  assert.equal(area.value, prefix + 'Ĭã' + suffix);
  await app.press('預覽匯入');
  const publish = form.querySelector('[name="publish"]');
  publish.checked = true;
  publish.dispatchEvent(new Event('change'));
  await app.press('確認匯入並交辦');
  assert.equal(await app.base.store.count('tasks', { title: 'Ĭã' }), 1);
  assert.equal(await app.base.store.count('tasks', { title: '蘇瓊' }), 0);
});

test('cancelling a pending read preserves the draft and never reopens the choice', async () => {
  const form = await listForm();
  const area = form.querySelector('[name="text"]');
  const pending = Promise.withResolvers();
  area.value = '原稿';
  await select(form, { size: 4, arrayBuffer: () => pending.promise });
  assert.equal(form.querySelector('[type="submit"]').disabled, true);
  await app.press('不讀這個檔案');
  assert.equal(area.disabled, false);
  assert.equal(area.value, '原稿');
  area.value = '改過的稿子';
  pending.resolve(Uint8Array.from(BOTH).buffer);
  await app.settled();
  assert.equal(area.value, '改過的稿子');
  assert.doesNotMatch(form.textContent, /用第一種讀法/);
});

test('a later file supersedes the earlier choice and a late read cannot follow the person to another page', async () => {
  const form = await pickList(BOTH);
  const area = form.querySelector('[name="text"]');
  const old = app.all('button').find((item) => item.textContent === '用第二種讀法');
  assert.ok(old);
  const first = Promise.withResolvers();
  await select(form, { size: 4, arrayBuffer: () => first.promise });
  await select(form, fileOf(Buffer.from('Ada')));
  first.resolve(Uint8Array.from(BOTH).buffer);
  await app.settled();
  old.click();
  assert.equal(area.value, 'Ada');
  assert.doesNotMatch(form.textContent, /用第二種讀法/);
  const second = Promise.withResolvers();
  await select(form, { size: 4, arrayBuffer: () => second.promise });
  await app.open('#/tasks');
  second.resolve(Uint8Array.from(BOTH).buffer);
  await app.settled();
  assert.equal(area.value, 'Ada');
  assert.equal(app.all('dialog').length, 0);
});

test('the check names whoever has only question marks left, before anybody is added', async (t) => {
  const base = openBase();
  t.after(() => base.store.close());
  const { people } = await base.must('POST', '/api/residents/read', { text: '小雨：溫柔\n小張：???\n小\uFFFD：安靜', era: 'living' });
  assert.deepEqual(people.map(({ notes }) => notes), [[], ['個性只剩下問號，原本的字已經不見了，請重新填。'], ['名字裡有壞掉的字，請重新填。']]);
});
