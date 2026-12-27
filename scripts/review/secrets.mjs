// What a record that is kept must not show: keys, one-time codes, and where on this computer it was made.
import { homedir } from 'node:os';

const KEY = /aeon_[a-z2-7]{32}/g;
const CODE = /\b[a-z2-7]{5}(?:-[a-z2-7]{5}){3}\b|(?<=\\*"code\\*":\s?\\*")[a-z2-7]{20}(?=\\*")/gi;
// The home folder in every way it is written, however often its slashes were escaped on the way.
const [disk, ...folders] = homedir().split(/[\\/]/).map((part) => RegExp.escape(part));
const HOME = new RegExp(`(?:${disk}|/${RegExp.escape(homedir().slice(0, 1))})[\\\\/]+${folders.join('[\\\\/]+')}`, 'gi');

export const hideSecrets = (text) => text.replace(HOME, '~').replace(KEY, 'aeon_（已遮住）').replace(CODE, '（代碼已遮住）');
