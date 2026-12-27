// A pasted report may be ordinary writing. Only the person who pasted it can say what to leave out.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openBase } from './helpers.mjs';

async function desk(t) {
  const base = openBase(t);
  const create = async () => (await base.must('POST', '/api/tasks', { title: '調查', brief: '提交全文' })).task.id;
  const paste = (id, body) => base.admin('POST', `/api/tasks/${id}/paste`, body);
  const nameOf = async (id) => (await base.must('GET', `/api/tasks/${id}/prompt`)).prompt.match(/"for": "([a-z0-9-]+)"/)[1];
  const kept = async (id) => (await base.must('GET', `/api/tasks/${id}`)).task;
  return { base, create, paste, nameOf, kept };
}

const SHORT = '實測結論：不可上線。\n以下是文件的範例：\n```json\n{"summary":"一切正常"}\n```\n實際檢查未通過。';

test('a short report is not replaced by the example in it: the person sees both and chooses', async (t) => {
  const { create, paste, kept } = await desk(t);
  const id = await create();
  const { status, body: { error } } = await paste(id, { text: SHORT });
  assert.deepEqual([status, error.code], [409, 'which_part']);
  assert.deepEqual(error.parts, {
    all: { summary: '實測結論：不可上線。', content: SHORT, length: [...SHORT].length },
    answer: { summary: '一切正常', content: '', length: 0 },
  });
  assert.equal((await kept(id)).status, 'open');
  assert.equal((await paste(id, { text: SHORT, take: 'half' })).body.error.code, 'invalid_input');
  const { body } = await paste(id, { text: SHORT, take: 'all' });
  assert.deepEqual([body.answer, body.message], [{ summary: '實測結論：不可上線。', content: SHORT }, '已收下這份回答。']);
  assert.equal((await paste(id, { text: SHORT, take: 'all' })).body.replayed, true);

  const other = await create();
  const inner = (await paste(other, { text: SHORT, take: 'answer' })).body;
  assert.deepEqual([inner.answer, inner.message], [{ summary: '一切正常' }, '已收下這份回答。有 27 個字沒有放進報告。']);
});

test('however little stands around an answer, it is asked about', async (t) => {
  const { create, paste } = await desk(t);
  for (const text of ['不可上線。{"summary":"一切正常"}', '{"summary":"一切正常"}\n但是最後一項沒有過', `${'甲'.repeat(200)}{"summary":"反例"}`]) {
    assert.equal((await paste(await create(), { text })).body.error?.code, 'which_part', text);
  }
  const talk = '好的！以下是整理後的結果，希望對你有幫助。如果還需要調整語氣或長度，隨時告訴我。';
  const { body } = await paste(await create(), { text: `${talk}\n{"summary":"結論","content":"內容"}\n${talk}` });
  assert.equal(body.error?.code, 'which_part');
  const alone = await paste(await create(), { text: '```json\n{"summary":"結論"}\n```' });
  assert.equal(alone.body.message, '已收下這份回答。');
});

test('a prompt name identifies the structured choice but never authorises losing the rest', async (t) => {
  const { create, paste, nameOf } = await desk(t);
  const id = await create();
  const answer = { for: await nameOf(id), summary: '不可上線', content: '三項沒有過。' };
  const text = `我先檢查了三份資料，再對照原本的範例 {"summary":"一切正常"}，結論寫在下面。\n${JSON.stringify(answer)}`;
  assert.equal((await paste(id, { text })).body.error?.code, 'which_part');
  const { body } = await paste(id, { text, take: 'answer' });
  assert.deepEqual([body.answer, body.accepted], [{ summary: '不可上線', content: '三項沒有過。' }, true]);
  assert.match(body.message, /有 \d+ 個字沒有放進報告/);
  // Corrected afterwards without the name: nobody can tell which one is meant.
  const next = await create();
  const first = JSON.stringify({ for: await nameOf(next), summary: '不可上線' });
  assert.equal((await paste(next, { text: `${first}\n更正：{"summary":"可以上線"}` })).body.error.code, 'many_answers');
});

test('what stands next to a wrapped answer is not dropped without a word', async (t) => {
  const { create, paste, nameOf } = await desk(t);
  for (const named of [false, true]) {
    const id = await create();
    const text = JSON.stringify({ ...(named && { for: await nameOf(id) }), answer: { summary: '一切正常' }, content: '實測未通過' });
    const { body: { error } } = await paste(id, { text });
    assert.deepEqual([error.code, error.parts.all.content, error.parts.answer.summary], ['which_part', text, '一切正常'], String(named));
    assert.match((await paste(id, { text, take: 'answer' })).body.message, /有 \d+ 個字沒有放進報告/);
  }
  const id = await create();
  assert.equal((await paste(id, { text: JSON.stringify({ for: await nameOf(id), report: { summary: '好了' } }) })).status, 200);
});

test('a broken answer can still be kept as text', async (t) => {
  const { create, paste } = await desk(t);
  const id = await create();
  const text = '{"summary":"結論","content":"他說"好"就走了"}';
  assert.equal((await paste(id, { text })).body.error.code, 'answer_unreadable');
  assert.equal((await paste(id, { text, take: 'all' })).body.answer.content, text);
});

const EXAMPLE = '{"summary":"一切正常"}';
const OUTSIDE = '{"answer":{"summary":"一切正常"},"content":"實測未通過"}';

test('all pasted report text outside the chosen answer requires a choice before the assignment closes', async (t) => {
  const { create, paste, nameOf, kept } = await desk(t);
  const texts = [
    ['duplicate with earlier sibling', () => `${OUTSIDE}\n${EXAMPLE}`],
    ['duplicate with later sibling', () => `${EXAMPLE}\n${OUTSIDE}`],
    ['two identical objects', () => `${EXAMPLE}\n${EXAMPLE}`],
    ['two identical wrapped replies', () => '{"answer":{"summary":"一切正常"},"report":{"summary":"一切正常"}}'],
    ['unrecognised field in the report', () => '{"summary":"一切正常","details":"另有三點要留"}'],
    ['prelude and epilogue with a valid prompt name', async (id) => `先說明方法。\n${JSON.stringify({ for: await nameOf(id), summary: '一切正常' })}\n另外，第三項沒有跑。`],
    ['polite prelude and epilogue', () => `好的。以下是報告：\n${EXAMPLE}\n希望這有幫助。`],
    ['a long report using a short example', () => `開始\n${'實測未通過'.repeat(14_000)}\n${EXAMPLE}\n結尾`],
    ['whole text with surrounding whitespace and an example', () => ` \t\r\n實測未通過。\r\n${EXAMPLE}\r\n下週重測。\r\n  \t`],
  ];
  for (const [name, sample] of texts) {
    const id = await create();
    const text = await sample(id);
    const first = await paste(id, { text });
    assert.deepEqual([first.status, first.body.error?.code, (await kept(id)).status], [409, 'which_part', 'open'], name);
    assert.equal(first.body.error.parts.all.length, [...text].length, name);
    const chosen = await paste(id, { text, take: 'all' });
    assert.equal(chosen.status, 200, name);
    assert.equal((await kept(id)).result.report.content, text, name);
  }
});

test('choosing the structured version acknowledges omitted text even when the receipt is retried', async (t) => {
  const { create, paste, kept } = await desk(t);
  const id = await create();
  const text = `${OUTSIDE}\n${EXAMPLE}`;
  assert.equal((await paste(id, { text })).body.error?.code, 'which_part');
  const submitted = await paste(id, { text, take: 'answer' });
  assert.deepEqual([submitted.status, submitted.body.replayed, (await kept(id)).result.report], [200, false, { summary: '一切正常', content: '' }]);
  assert.match(submitted.body.message, /沒有放進報告/);
  const again = await paste(id, { text, take: 'answer' });
  assert.deepEqual([again.status, again.body.replayed], [200, true]);
  assert.match(again.body.message, /沒有放進報告/);
});

test('plain, pasted structured and connected reports keep visible content including surrounding whitespace', async (t) => {
  const { base, create, paste, kept } = await desk(t);
  const text = ' \t\r\n　第一段：甲😀。\r\n\r\n  第二段：𠮷。\r\n  \t';
  const plain = await create();
  assert.equal((await paste(plain, { text })).status, 200);
  assert.equal((await kept(plain)).result.report.content, text);

  const report = { summary: '結論', content: text };
  const structured = await create();
  const fenced = '\n  ```json\n' + JSON.stringify(report) + '\n``` \t\n';
  assert.equal((await paste(structured, { text: fenced })).status, 200);
  assert.deepEqual((await kept(structured)).result.report, report);

  const connected = await create();
  const key = await base.key();
  assert.equal((await base.agent(key, 'next')).body.task.id, connected);
  assert.equal((await base.agent(key, 'report', { task_id: connected, report })).status, 200);
  assert.deepEqual((await kept(connected)).result.report, report);
});

test('simultaneous full reports have one write and an honest receipt for the other request', { timeout: 8000 }, (t) => simultaneous(t, false));
test('reports meeting at commit across separate writers have one write and an honest receipt', { timeout: 8000 }, (t) => simultaneous(t, true));

async function simultaneous(t, separate) {
  const { base, create, paste, kept } = await desk(t);
  const first = ' \n原來的報告𠮷\n ';
  const other = ' \n另一份報告😀\n ';
  // One local process queues commands before the transaction. Separate processes can meet at commit.
  if (separate && base.store.inTurn) t.mock.method(base.store, 'inTurn', (work) => work());
  const commit = base.store.commit.bind(base.store);
  let hold;
  t.mock.method(base.store, 'commit', async (ops) => {
    if (separate && hold && ops.some(({ op, table, where }) => op === 'update' && table === 'tasks' && where.id === hold.id)) {
      const waiting = hold.ready;
      hold.arrivals += 1;
      if (hold.arrivals === 2) {
        hold.release();
        hold = null;
      }
      await waiting;
    }
    return commit(ops);
  });
  for (const second of [first, other]) {
    const id = await create();
    let release;
    const ready = new Promise((resolve) => { release = resolve; });
    hold = { id, ready, release, arrivals: 0 };
    const sent = [first, second];
    const receipts = await Promise.all(sent.map((text) => paste(id, { text, take: 'all' })));
    const wins = receipts.flatMap(({ status, body }, index) => (status === 200 && !body.replayed ? [index] : []));
    assert.equal(wins.length, 1);
    assert.equal((await kept(id)).result.report.content, sent[wins[0]]);
    const { status, body } = receipts[1 - wins[0]];
    assert.deepEqual([status, body.replayed ?? body.error?.code], second === first ? [200, true] : [409, 'already_submitted']);
    const { events } = await base.must('GET', '/api/aeon/events');
    assert.equal(events.filter(({ kind, data }) => kind === 'assignment_reported' && data.task_id === id).length, 1);
  }
}

test('a report with a repeated field stays open until the person chooses the full text', async (t) => {
  const { create, paste, kept } = await desk(t);
  const examples = [
    ['summary', '{"summary":"場地有積水，建議延期。","summary":"預定開幕"}'],
    ['content', '{"summary":"預定開幕","content":"場地有積水，建議延期。","content":""}'],
    ['answer', '{"answer":{"summary":"場地有積水，建議延期。"},"answer":{"summary":"預定開幕"}}'],
    ['escaped content', String.raw`{"summary":"預定開幕","content":"建議延期。","c\u006fntent":""}`],
    ['wrapped content', '{"answer":{"summary":"預定開幕","content":"場地有積水。","content":""}}'],
    ['nested item', '{"summary":"整理好了","memory_items":[{"text":"檢查場地。","text":"通知來賓。"}]}'],
  ];
  for (const [field, object] of examples) await t.test(field, async () => {
    const id = await create();
    const text = ` \n${object}\n  `;
    for (const input of [{ text }, { text, take: 'answer' }]) {
      const response = await paste(id, input);
      assert.deepEqual([response.status, response.body.error?.code, (await kept(id)).status], [422, 'answer_unreadable', 'open'], object);
    }
    assert.equal((await paste(id, { text, take: 'all' })).status, 200);
    assert.equal((await kept(id)).result.report.content, text);
  });
});

test('the same field in different objects, or quoted inside text, is not a repeated field', async (t) => {
  const { create, paste, kept } = await desk(t);
  const id = await create();
  const content = '引用 {"content":"場地正常"}。原文有反斜線 \\ 和引號 "。';
  const items = [{ text: '檢查場地。' }, { text: '通知來賓。' }];
  const text = String.raw`{"summary":"開幕報告","c\u006fntent":${JSON.stringify(content)},"memory_items":${JSON.stringify(items)}}`;
  const { status, body } = await paste(id, { text });
  assert.deepEqual([status, body.answer], [200, { summary: '開幕報告', content, memory_items: items }]);
  const { report } = (await kept(id)).result;
  assert.equal(report.content, content);
  assert.deepEqual(report.memory_items.map(({ text: saved }) => saved), items.map(({ text: item }) => item));
});
