// The official logo files in brand/, used exactly as supplied. An admin who renames the system sees that name instead.
import { h } from './ui.mjs';

const OFFICIAL = { name: '紀元', name_en: 'AEON' };
const OFFICIAL_NAME = 'AEON｜紀元';

const isOfficial = (aeon) => !aeon || Object.entries(OFFICIAL).every(([field, value]) => aeon[field] === value);

// The name in words.
export const nameOf = (aeon) => (isOfficial(aeon) ? OFFICIAL_NAME : aeon.name);

// The title of the browser tab. The number tells somebody who works in another tab that something waits for them.
export const tabTitle = (page, overview) => `${overview?.needs_you ? `(${overview.needs_you}) ` : ''}${[page, nameOf(overview?.aeon)].filter(Boolean).join(' - ')}`;

// Both versions are in the page; the theme shows one of them. What stands around it carries the name.
export const officialLogo = () => [['AEON', 'on-light'], ['AEON-White', 'on-dark']].map(([file, theme]) => h(`img.${theme}`, { src: `brand/${file}.svg`, alt: '' }));

export const brandMark = (aeon) => (isOfficial(aeon) ? officialLogo() : h('span.clip', null, aeon.name));
