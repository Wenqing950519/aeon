// Light or dark: the address wins (?theme=dark), then the admin's last choice, then the computer's setting.
const KEY = 'theme';
const THEMES = ['light', 'dark'];
const root = document.documentElement;

export const isDark = () => (root.dataset.theme ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) === 'dark';

export function toggleTheme() {
  root.dataset.theme = isDark() ? 'light' : 'dark';
  localStorage.setItem(KEY, root.dataset.theme);
}

export function applyTheme() {
  const wanted = [new URLSearchParams(location.search).get(KEY), localStorage.getItem(KEY)].find((name) => THEMES.includes(name));
  if (wanted) root.dataset.theme = wanted;
}
