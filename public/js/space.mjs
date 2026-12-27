// This document and all of its requests belong to one space. Only a new document may change it.
const ids = new URLSearchParams(globalThis.location?.search).getAll('space');
// Never let an empty, duplicated or malformed address turn into the daily space.
export const spaceId = !ids.length ? 'daily' : ids.length === 1 && /^[a-zA-Z0-9_-]+$/.test(ids[0]) ? ids[0] : 'invalid';
export const isResearch = spaceId !== 'daily';
export const spaceHome = (id) => `?space=${encodeURIComponent(id)}#/overview`;
