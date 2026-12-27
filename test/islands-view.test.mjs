import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const html = () => readFileSync(new URL('../public/islands.html', import.meta.url), 'utf8');

test('the observation station provides a standalone, same-origin player shell', () => {
  const page = html();
  assert.match(page, /<html lang="zh-Hant">/);
  assert.match(page, /<img src="\.\/brand\/AEON\.svg"/);
  assert.match(page, /href="\.\/islands\/view\.css"/);
  assert.match(page, /<script type="module" src="\.\/islands\/main\.mjs"><\/script>/);
  assert.match(page, /<div id="stage"/);
  assert.doesNotMatch(page, /(?:src|href)="(?:https?:)?\/\//);
});

test('the observation station uses keyboard-operable controls and named dialogs', () => {
  const page = html();
  assert.match(page, /<button[^>]+id="play-toggle"[^>]+aria-label="播放"/);
  assert.match(page, /<label[^>]+for="play-position"/);
  assert.match(page, /<input[^>]+id="play-position"[^>]+type="range"/);
  assert.match(page, /<label[^>]+for="play-speed"/);
  assert.match(page, /<select[^>]+id="play-speed"/);
  assert.match(page, /<dialog[^>]+id="activity-dialog"[^>]+aria-labelledby="activity-heading"/);
  assert.match(page, /<dialog[^>]+id="info-dialog"[^>]+aria-labelledby="info-heading"/);
});
