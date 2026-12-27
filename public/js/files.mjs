// Hands the admin a file. content is a Blob, or anything JSON can hold.
import { h } from './ui.mjs';

const KEEP = 10_000;

export function saveFile(name, content) {
  const href = URL.createObjectURL(content instanceof Blob ? content : new Blob([JSON.stringify(content, null, 2)], { type: 'application/json' }));
  h('a', { href, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(href), KEEP);
}
