// 任務: the queue, and one task with its manual relay.
import { taskDetail } from './task-detail.mjs';
import { openTaskForm } from './task-form.mjs';
import { taskQueue } from './task-queue.mjs';

const TEXT = { title: '任務' };

function render(ctx) {
  if (ctx.params.id) return taskDetail(ctx);
  const { new: start, resident } = ctx.query;
  if (start) {
    openTaskForm(ctx, { start, residentId: resident });
    ctx.setQuery({ new: null, resident: null });
  }
  return taskQueue(ctx);
}

export default {
  id: 'tasks',
  route: '/tasks',
  also: ['/tasks/:id'],
  title: TEXT.title,
  nav: { label: TEXT.title, icon: 'task' },
  styles: 'tasks',
  render,
};
