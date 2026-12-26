// Style sheets that belong to one page or to the world boards. Each is added once and stays.
import { h } from './ui.mjs';

// name: css/pages/<name>.css. Resolves when the sheet is in place, so nothing is drawn unstyled.
export function loadStyles(name) {
  if (!name || document.querySelector(`link[data-page="${name}"]`)) return null;
  return new Promise((resolve) => {
    document.head.append(h('link', { rel: 'stylesheet', href: `css/pages/${name}.css`, 'data-page': name, onload: resolve, onerror: resolve }));
  });
}
