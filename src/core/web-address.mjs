// Links returned by a search are candidates, never fetch destinations for AEON.
// Only the configured search service receives a validated public page address.
const NONPUBLIC = /(?:^|\.)(?:invalid|example|test|onion|local|localhost|localdomain|internal|home|corp|lan|intranet|private|arpa|nip\.io|sslip\.io|aeon\.lisheng\.cv)$/i;
const ACTION = /(?:^|[./_-])(?:auth|oauth|log[-_]?in|log[-_]?out|sign[-_]?in|sign[-_]?out|register|account|payment|pay|cart|checkout|unsubscribe|callback|redirect|download|admin|private|session|api|webhook|reset|delete|remove|invite)(?:$|[./_-])/i;
const FILE = /\.(?:apk|bin|bat|cmd|com|js|exe|dmg|ps1|sh|msi|jar|deb|zip|rar|tar|gz|7z|epub|mobi|docx?|xlsx?|iso|mp[34]|wav|jpe?g|png|gif)$/i;
const IDENTIFIER = /^(?:id|article|articleid|page|p|v|book|isbn|pid|curid|doi|lang|title|chapter|document|year|vol|issue|n|item)$/i;

function readable(url) {
  const path = decodeURIComponent(url.pathname);
  if (/[%?#\\@=;\p{Cc}\p{Cf}]/u.test(path) || ACTION.test(path) || FILE.test(path)) return false;
  if (url.searchParams.size > 4) return false;
  for (const [key, value] of url.searchParams) {
    if (!IDENTIFIER.test(key) || !/^[\p{L}\p{M}\d_.() /-]{1,100}$/u.test(value) || value.includes('//')) return false;
  }
  return true;
}

export function publicAddress(value) {
  if (typeof value !== 'string' || value.length > 500 || !/^https:\/\//i.test(value) || /[\s\\#@\p{Cc}\p{Cf}]/u.test(value)) return null;
  try {
    const url = new URL(value);
    const host = url.hostname;
    if (url.href.length > 500 || url.port || url.username || url.password || host.length > 253 || NONPUBLIC.test(host)) return null;
    if (!/^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+(?:[a-z]{2,63}|xn--[a-z\d-]{2,59})$/i.test(host)) return null;
    if (/aeon_[a-z2-7]{32}/i.test(decodeURIComponent(url.href))) return null;
    return readable(url) ? url.href : null;
  } catch {
    return null;
  }
}
