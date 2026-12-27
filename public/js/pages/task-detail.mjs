// One task: what the AI receives on the left; its state, its result or the manual relay on the right.
import { shared } from '../api.mjs';
import { pageFrame } from '../components.mjs';
import { loadStyles } from '../styles.mjs';
import { h } from '../ui.mjs';
import { packetPanel } from './task-packet.mjs';
import { pastePanel } from './task-paste.mjs';
import { statePanel } from './task-result.mjs';
import { isWaiting, minutesLeft, namesOf, taskPlace, taskTitle } from './task-words.mjs';

const TEXT = { back: '任務' };

// The task may close between two requests; then there is simply no prompt any more.
async function readPrompt(ctx, task) {
  if (!isWaiting(task)) return null;
  try {
    return await ctx.api.get(`/tasks/${task.id}/prompt`);
  } catch (error) {
    if (error.code === 'task_closed') return null;
    throw error;
  }
}

async function load(ctx) {
  const { task, ...rest } = await ctx.api.get(`/tasks/${ctx.params.id}`);
  const [prompt, overview] = await Promise.all([readPrompt(ctx, task), ctx.readOverview()]);
  return {
    ...rest, prompt,
    task: { ...task, minutes: minutesLeft(task) },
    names: namesOf(task.people),
    resident: task.resident_id && { name: task.resident_name, color: task.resident_color },
    aeonPaused: overview.aeon.paused,
  };
}

export async function taskDetail(ctx) {
  // The regions refresh at the same moment, so they share one round of requests.
  const read = shared(() => load(ctx));
  const [{ task }] = await Promise.all([read(), loadStyles('paste')]); // An unknown task shows the page's own error.
  const paste = pastePanel(ctx, task);
  const title = taskTitle(task);
  ctx.setTitle(title);
  return pageFrame({
    title,
    crumb: { label: TEXT.back, href: '#/tasks' },
    aside: h('span.quiet', null, taskPlace(task)),
    body: h('div.task-page', null,
      ctx.live({ load: read, draw: (data) => packetPanel(ctx, data) }),
      h('div.task-right', null,
        paste.learned,
        ctx.live({
          selector: 'div.task-live',
          load: read,
          draw: (data) => {
            paste.update({ open: isWaiting(data.task), ...data.prompt });
            return statePanel(ctx, data);
          },
        }),
        paste.node)),
  });
}
