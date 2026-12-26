// One task: what the AI receives on the left; its state, its result or the manual relay on the right.
import { shared } from '../api.mjs';
import { pageFrame } from '../components.mjs';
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
    return (await ctx.api.get(`/tasks/${task.id}/prompt`)).prompt;
  } catch (error) {
    if (error.code === 'task_closed') return null;
    throw error;
  }
}

const pickWorld = ({ id, status, round, round_status: state, template_name: template }) => ({ id, status, round, round_status: state, template_name: template });

async function load(ctx) {
  const { task, packet } = await ctx.api.get(`/tasks/${ctx.params.id}`);
  const [detail, person, prompt, overview] = await Promise.all([
    task.world_id && ctx.api.get(`/worlds/${task.world_id}`),
    task.resident_id && ctx.api.get(`/residents/${task.resident_id}`),
    readPrompt(ctx, task),
    ctx.readOverview(),
  ]);
  return {
    task: { ...task, minutes: minutesLeft(task) },
    packet, prompt,
    names: namesOf(task.people),
    world: detail && pickWorld(detail.world),
    waiting: (detail?.tasks ?? []).map(({ id, kind, status, resident_name: name }) => ({ id, kind, status, resident_name: name })),
    // What the resident remembers today, to tell whether a condensed memory is already in use.
    resident: person && { name: person.resident.name, color: person.resident.color, head: person.memory.items.map(({ text }) => text) },
    aeonPaused: overview.aeon.paused,
    needsAdmin: overview.attention.some(({ kind, task_id: id }) => kind === 'memory_tidy' && id === task.id),
  };
}

export async function taskDetail(ctx) {
  // The regions refresh at the same moment, so they share one round of requests.
  const read = shared(() => load(ctx));
  const { task } = await read(); // An unknown task shows the page's own error.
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
            paste.update({ open: isWaiting(data.task), prompt: data.prompt });
            return statePanel(ctx, data);
          },
        }),
        paste.node)),
  });
}
