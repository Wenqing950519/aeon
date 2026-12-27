// Folders outside the project where a reviewer works, so nothing it changes reaches the project.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, symlinkSync } from 'node:fs';
import path from 'node:path';

const git = (folder, ...args) => execFileSync('git', ['-C', folder, ...args], { encoding: 'utf8' }).trim();

export const currentCommit = () => git('.', 'rev-parse', 'HEAD');
export const unsavedChanges = () => git('.', 'status', '--porcelain', '--', '.', ':!review').split('\n').filter(Boolean);

// Only the files of one commit, for the AEON of one beginner. It needs no packages, and it is thrown away afterwards.
export function siteAt(folder, commit) {
  git('.', 'clone', '--quiet', '--shared', '--no-checkout', path.resolve('.'), folder);
  git(folder, 'checkout', '--quiet', '--detach', commit);
  return folder;
}

// A separate clone at one commit. Going back to it later keeps the reviewer's own new files.
// What the project and the other reviewers think is taken out, so each one judges for itself.
export function copyAt(folder, commit) {
  if (!existsSync(folder)) {
    mkdirSync(path.dirname(folder), { recursive: true });
    git('.', 'clone', '--quiet', '--no-hardlinks', path.resolve('.'), folder);
    symlinkSync(path.resolve('node_modules'), path.join(folder, 'node_modules'), 'junction');
  }
  git(folder, 'fetch', '--quiet', path.resolve('.'), 'HEAD');
  git(folder, 'checkout', '--quiet', '--force', '--detach', commit);
  for (const opinion of ['rounds', 'ledger.json']) rmSync(path.join(folder, 'review', opinion), { recursive: true, force: true });
  return folder;
}
