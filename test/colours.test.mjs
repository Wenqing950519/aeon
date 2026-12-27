// Every colour that carries a meaning has to be told from what lies behind it, in both themes (WCAG 2.2, 1.4.3 and 1.4.11).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { contrast } from './page-check.browser.mjs';

const THEMES = ['light', 'dark'];
const SURFACES = ['bg', 'surface', 'sunk', 'raised'];
const TEXT = ['ink', 'ink-2', 'ink-3'];
const MARKS = ['resident', 'world', 'task', 'neutral', 'waiting', 'amber-mark', 'red', ...Array.from({ length: 8 }, (_, index) => `cat-${index + 1}`)];
// What is written on a coloured ground.
const WASHES = [['amber', 'amber-wash'], ['red', 'red-wash'], ['ink', 'amber-wash'], ['ink', 'red-wash'], ['ink-2', 'amber-wash'], ['ink-2', 'red-wash']];

const parts = (value) => [1, 3, 5].map((at) => Number.parseInt(value.slice(at, at + 2), 16));
const styles = readFileSync(new URL('../public/css/tokens.css', import.meta.url), 'utf8');
const tokens = new Map([...styles.matchAll(/--([a-z0-9-]+): light-dark\((#[0-9a-f]{6}), (#[0-9a-f]{6})\)/g)].map(([, name, light, dark]) => [name, { light: parts(light), dark: parts(dark) }]));

function tooClose(pairs, least) {
  return THEMES.flatMap((theme) => pairs
    .map(([front, back]) => ({ front, back, found: contrast(tokens.get(front)[theme], tokens.get(back)[theme]) }))
    .filter(({ found }) => found < least)
    .map(({ front, back, found }) => `${theme}: ${front} on ${back} ${found.toFixed(2)}`));
}

const onEverySurface = (names) => names.flatMap((name) => SURFACES.map((surface) => [name, surface]));

test('text can be read on every surface', () => {
  assert.deepEqual(tooClose([...onEverySurface(TEXT), ...WASHES], 4.5), []);
});

test('marks, bars and icons stand out from every surface', () => {
  assert.deepEqual(tooClose(onEverySurface(MARKS), 3), []);
});
