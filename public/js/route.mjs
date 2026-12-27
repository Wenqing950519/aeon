// The part of the address after the #: which page is open, and what it shows.
const HOME = '/overview';

// An address somebody cut off in the middle cannot be read. It then belongs to no page.
function readPart(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    return null;
  }
}

// route: '/residents/:id'. Returns { id } when the path belongs to it, otherwise null.
export function matchRoute(route, path) {
  const wanted = route.split('/');
  const given = path.split('/');
  if (wanted.length !== given.length) return null;
  const params = {};
  for (const [index, part] of wanted.entries()) {
    const value = readPart(given[index]);
    if (part.startsWith(':') && value) params[part.slice(1)] = value;
    else if (part !== given[index]) return null;
  }
  return params;
}

export function readAddress(hash) {
  const [path, search] = (hash.slice(1).replace(/^\/$/, '') || HOME).split('?');
  return { path, query: Object.fromEntries(new URLSearchParams(search)) };
}

export function writeAddress(path, query = {}) {
  const search = new URLSearchParams(Object.entries(query).filter(([, value]) => value != null && value !== ''));
  return `#${path}${search.size ? `?${search}` : ''}`;
}
