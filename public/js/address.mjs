// What the page's own address says about where AEON runs.
export const isOwnComputer = (host) => /^(localhost|127(\.\d+){3}|\[::1\])$/.test(host);

// The same address on https, or null when the page may stay where it is.
export function secureAddress(href) {
  const url = new URL(href);
  if (url.protocol !== 'http:' || isOwnComputer(url.hostname)) return null;
  url.protocol = 'https:';
  return url.href;
}
