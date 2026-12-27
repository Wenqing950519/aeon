// A beginner may have to return the entire text intended for a colleague. Only the adjudicator needs it.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

function simulate(t, end) {
  const folder = mkdtempSync(path.join(tmpdir(), 'aeon-output-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  mkdirSync(path.join(folder, 'review'));
  const command = path.join(folder, 'writer.cjs');
  writeFileSync(command, `
    const fs = require('node:fs');
    const output = process.argv.indexOf('-o');
    if (output >= 0) fs.writeFileSync(process.argv[output + 1], '整份交付');
    console.error('畫面裡的其他資料');
    const say = (event) => console.log(JSON.stringify(event));
    say({type:'thread.started', thread_id:'session'});
    say({type:'item.completed', item:{type:'agent_message', text:'先前一步'}});
    say({type:'item.completed', item:{type:'agent_message', text:'整份交付'}});
    if (${end}) say({type:'turn.completed', usage:{input_tokens:13}});
    else {say({type:'error', message:'中途停止'});process.exitCode = 1;}
  `);
  const config = JSON.parse(readFileSync('review/reviewer.json', 'utf8'));
  assert.ok(config.access.browser.includes('--ephemeral'), 'a new browser session must leave no transcript');
  Object.assign(config, { program: process.execPath, start: [command] });
  writeFileSync(path.join(folder, 'review/reviewer.json'), JSON.stringify(config));
  const url = new URL('../scripts/review/reviewer.mjs', import.meta.url);
  const run = `import {callReviewer} from '${url}';
    const out = process.cwd();
    console.log(JSON.stringify(await callReviewer({folder:out, out, prompt:'只傳給同事', access:'browser'})))`;
  const result = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', run], { cwd: folder, encoding: 'utf8' }));
  assert.deepEqual(readdirSync(folder).sort(), ['review', 'temp', 'writer.cjs']);
  return result;
}

test('a browser delivery reaches the check in memory with no transcript on disk', (t) => {
  const result = simulate(t, true);
  assert.equal(result.text, '整份交付');
  assert.equal(result.thread, 'session');
  assert.equal(result.usage.input_tokens, 13);
});

test('an interrupted beginner cannot hand in an earlier interim message', (t) => {
  const result = simulate(t, false);
  assert.equal(result.text, '');
  assert.equal(result.refusal, '中途停止');
});
