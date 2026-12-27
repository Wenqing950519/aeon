// The dialog that hands out a new task, with a ready-made text for condensing a memory.
import { button, notice } from '../components.mjs';
import { openForm, selectField, textField } from '../forms.mjs';
import { confirmAction } from '../overlay.mjs';

const TEXT = {
  title: '交辦一件任務',
  action: '交辦出去',
  done: '任務交辦好了，等 AI 來領。',
  name: '標題',
  namePlaceholder: '例如：整理市集規則',
  brief: '要做什麼',
  briefHelp: '用平常說話的方式寫清楚。AI 看不到你電腦裡的檔案，需要的資料請貼進來。',
  resident: '給哪位居民',
  residentHelp: '選了居民，AI 會用這位居民的個性和記憶來做。',
  anyone: '不指定',
  deliverable: '要交回什麼',
  deliverablePlaceholder: '沒寫的話，會請 AI 交一份附摘要的白話報告',
  tidyHint: '居民的記憶太多或太亂時，可以請 AI 整理。',
  tidyUse: '套用「整理記憶」',
  tidy: {
    title: '整理記憶',
    brief: '請整理這位居民目前的記憶。把意思重複的合併成一條，刪掉過時或沒有用的，保留真正會影響以後決定的。不要加入原本沒有的事。整理後最多 20 條，每條一句白話。',
    deliverable: '整理後的完整記憶清單，加上一段摘要，說明合併了什麼、刪掉了什麼。',
  },
  cancelTitle: '要取消這件任務嗎？',
  cancelText: (title) => `「${title}」取消後，AI 就不能再交回答案。`,
  cancel: '取消任務',
  cancelled: '任務取消了。',
};

function useTidy(form) {
  for (const [name, value] of Object.entries(TEXT.tidy)) form.elements[name].value = value;
  form.elements.resident_id.required = true;
  form.elements.resident_id.focus();
}

// start: 'tidy' fills in the ready-made text; residentId picks the resident.
export async function openTaskForm(ctx, { start, residentId } = {}) {
  const { residents } = await ctx.api.get('/residents/names');
  const people = residents.filter(({ status }) => status === 'active').map(({ id, name }) => ({ value: id, label: name }));
  const { node } = openForm({
    title: TEXT.title,
    action: TEXT.action,
    done: TEXT.done,
    kind: 'drawer',
    fields: [
      notice({ text: TEXT.tidyHint, action: button(TEXT.tidyUse, { small: true, onclick: (pressed) => useTidy(pressed.closest('form')) }) }),
      textField({ name: 'title', label: TEXT.name, placeholder: TEXT.namePlaceholder, max: 120 }),
      textField({ name: 'brief', label: TEXT.brief, help: TEXT.briefHelp, lines: 6, max: 8000 }),
      selectField({ name: 'resident_id', label: TEXT.resident, help: TEXT.residentHelp, optional: true, value: residentId, options: [{ value: '', label: TEXT.anyone }, ...people] }),
      textField({ name: 'deliverable', label: TEXT.deliverable, optional: true, lines: 2, max: 1000, placeholder: TEXT.deliverablePlaceholder }),
    ],
    onSubmit: async (values) => {
      const { task } = await ctx.api.post('/tasks', values);
      ctx.go(`/tasks/${task.id}`);
    },
  });
  if (start === 'tidy') useTidy(node.querySelector('form'));
}

export async function cancelTask(ctx, pressed, task) {
  const agreed = await confirmAction({ title: TEXT.cancelTitle, text: TEXT.cancelText(task.title), action: TEXT.cancel, danger: true });
  if (agreed) await ctx.act(pressed, () => ctx.api.post(`/tasks/${task.id}/cancel`), { done: TEXT.cancelled });
}
