// The form for adding a resident and for changing one.
import { openForm, switchField, textField } from '../forms.mjs';
import { h } from '../ui.mjs';

const TEXT = {
  add: '加一位居民', edit: (name) => `修改${name}的資料`, save: '儲存', added: '新居民加入了。', saved: '已儲存。',
  name: '名字', namePlaceholder: '例如：小滿',
  persona: '個性', personaHelp: '他是誰、怎麼說話。可以先留白，之後隨時能改。', personaPlaceholder: '例如：好奇、慢熟，喜歡修東西',
  more: '更多設定',
  core: '核心', coreHelp: '只有你能改，居民寫的心得動不到這裡。',
  role: '角色', rolePlaceholder: '例如：學徒',
  values: '在意什麼', valuesPlaceholder: '例如：學習、感謝',
  boundaries: '底線', boundariesPlaceholder: '例如：不懂就問，不裝懂',
  auto: '心得自動通過', autoHelp: '打開後，符合條件的心得可自動寫進記憶。來自即時網頁、社群回覆，或內容可疑的心得，仍要由你審核。',
};

const toBody = ({ name, persona = '', role = '', values = '', boundaries = '', auto_approve: automatic }) => ({ name, persona, core: { role, values, boundaries }, auto_approve: automatic });

const coreField = (name, value) => textField({ name, label: TEXT[name], placeholder: TEXT[`${name}Placeholder`], value, max: 500, optional: true });

function openResidentForm({ resident, ...options }) {
  const { name, persona, core = {}, auto_approve: automatic } = resident ?? {};
  const isSet = automatic || Object.values(core).some(Boolean);
  return openForm({
    ...options,
    kind: 'drawer',
    fields: [
      textField({ name: 'name', label: TEXT.name, placeholder: TEXT.namePlaceholder, value: name, max: 40 }),
      textField({ name: 'persona', label: TEXT.persona, help: TEXT.personaHelp, placeholder: TEXT.personaPlaceholder, value: persona, max: 2000, lines: 2, optional: true }),
      h('details', { open: isSet }, h('summary', null, TEXT.more), h('div.form', null,
        h('fieldset.core-fields', null, h('legend', null, TEXT.core), h('p.field-help', null, TEXT.coreHelp), ['role', 'values', 'boundaries'].map((field) => coreField(field, core[field]))),
        switchField({ name: 'auto_approve', label: TEXT.auto, help: TEXT.autoHelp, checked: automatic }))),
    ],
  });
}

// joined(resident) runs once the new resident is there. Without it the page of the resident opens.
export const addResident = (ctx, joined = ({ id }) => ctx.go(`/residents/${id}`)) => openResidentForm({
  title: TEXT.add,
  action: TEXT.add,
  done: TEXT.added,
  onSubmit: async (values) => {
    const { resident } = await ctx.api.post('/residents', toBody(values));
    await joined(resident);
  },
});

export const editResident = (ctx, resident) => openResidentForm({
  resident,
  title: TEXT.edit(resident.name),
  action: TEXT.save,
  done: TEXT.saved,
  onSubmit: async (values) => {
    await ctx.api.patch(`/residents/${resident.id}`, toBody(values));
    await ctx.refresh();
  },
});
