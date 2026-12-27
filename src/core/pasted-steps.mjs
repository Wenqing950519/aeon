// Tasks that go on step by step, answered by way of a chat AI: several steps in one answer, and what became of them, for
// the person who carried it.
import { sameValue } from './canonical.mjs';
import { templateById } from '../templates/index.mjs';

const COPY_AGAIN = '請再按一次「複製任務」，把新的內容貼給 AI，繼續下一步。';
const BEFORE = '這份回答之前就收下了。';
const plain = (text) => text.replace(/（`[^`]*`）/g, '').replaceAll('`', '');

export const isStepwise = (task, world) => task.kind === 'turn' && templateById(world.template).meta.mode === 'episode';
export const actionsIn = (answer) => (Array.isArray(answer.steps) && answer.steps.length ? answer.steps : [answer]);

const tellSteps = (template, taken) => taken.map(({ step, action, observation }) => ({ step, text: plain(template.tellStep({ action, observation })), refused: Boolean(template.refusedBecause(observation)) }));

// How the last step ended: in one word for the first time, in a sentence of its own when the answer comes in again.
function tellTaken({ taken, sent, isRefused, isFinished, isAgain }) {
  if (isAgain) return BEFORE;
  if (isFinished && !isRefused) return '已收下這份回答。';
  return isRefused ? '' : `${sent > 1 ? `這 ${taken.length} 步都` : '這一步'}已收下。`;
}

function tellRefusal(template, { taken, sent, refusal }) {
  if (!refusal) return '';
  const left = sent - taken.length;
  return `商店沒有接受${sent > 1 ? `第 ${taken.at(-1).step} 步` : '這一步'}：${plain(refusal)}。${left > 0 ? `後面 ${left} 步沒有做，因為寫的時候還不知道這件事。` : ''}`;
}

function tellNext({ ended, isOver, isAgain, isRefused, copyAgain }) {
  if (ended === 'step_limit') return '步數用完了，這件任務到此結束。';
  if (ended) return isAgain || isRefused ? '這件任務做完了。' : '';
  return isOver ? '這件任務後來已經做完了。' : copyAgain;
}

// What became of the steps in one answer. `isAgain`: it came in before, and is told the same way as then. `isOver`: the
// task has ended meanwhile.
export function describeSteps(template, { taken, sent, copyAgain = COPY_AGAIN, isAgain = false, isOver = false }) {
  const { done, ended, observation } = taken.at(-1);
  const refusal = template.refusedBecause(observation);
  const isRefused = Boolean(refusal);
  const message = [
    tellTaken({ taken, sent, isRefused, isFinished: ended === 'finished', isAgain }),
    tellRefusal(template, { taken, sent, refusal }),
    tellNext({ ended, isOver, isAgain, isRefused, copyAgain }),
  ].join('');
  return { done: done || isOver, observation, refused: isRefused, steps: tellSteps(template, taken), message };
}

// The steps this answer brought when it came in at `step`, or null when the recorded ones are not from it. An answer may
// have held more steps than there were left; then the record ends before it does.
function readBack(template, { made, step, actions, isOver }) {
  const taken = [];
  for (const [index, written] of actions.entries()) {
    const at = step - 1 + index;
    const recorded = made[at];
    if (!recorded && isOver && taken.length) break;
    if (!recorded || !sameValue(recorded.action, template.fillIn(made.slice(0, at), written))) return null;
    taken.push({ step: at + 1, ...recorded, done: false, ended: null });
    if (template.refusedBecause(recorded.observation)) break;
  }
  return taken;
}

// The steps an answer brought before, as they were told then. Without the number of its first step it can only be the
// last ones on the record. For a warning before a repeated decision, also consider earlier steps.
export function stepsBefore(template, { task, step, actions, anywhere = false }) {
  const { steps: made = [], ended = null } = task.result ?? {};
  const starts = step ? [step] : made.map((_, index) => made.length - index);
  const taken = starts.map((start) => readBack(template, { made, step: start, actions, isOver: task.status === 'done' })).find((found) => found && (step || anywhere || found.at(-1).step === made.length));
  if (!taken) return null;
  if (task.status === 'done' && taken.at(-1).step === made.length) Object.assign(taken.at(-1), { done: true, ended });
  return taken;
}
