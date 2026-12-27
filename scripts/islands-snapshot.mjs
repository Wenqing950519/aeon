import { validateReplay } from '../public/islands/replay-schema.mjs';

export function validateSnapshot(snapshot) {
  const checked = validateReplay(snapshot);
  if (!checked) throw new Error('公開回放檔案格式不正確。');
  return checked;
}

export function projectCompletion(completion, edition, demo) {
  const { action, steps } = completion;
  const kind = completion.kind === 'turn' ? completion.template : completion.kind;
  const fixed = { host: ['ruling'], assignment: ['report'] };
  const moments = kind === 'procurement' ? steps.map((step) => step.success === 1 ? step.action : 'refused') : fixed[kind] ?? [action];
  return validateSnapshot({ version: 1, edition, demo, kind, events: ['start', ...moments, 'done'] });
}
