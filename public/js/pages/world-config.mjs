// The settings of a template, built from what the API says about them.
import { numberField, selectField, textField } from '../forms.mjs';
import { h } from '../ui.mjs';
import { catalogField, readCatalog } from './catalog-field.mjs';

const CONFIG = 'config.';
const LONG_TEXT = 100;

const OPTIONS = {
  discussion: ['各自作答', '可在下一回合看到其他居民公開的推薦'],
  citation_mode: ['自願引用', '做出選擇時須引用一份資料'],
};

export function configField(field, chosen, values, template) {
  const name = `${CONFIG}${field.key}`;
  const value = values[name] ?? field.default;
  if (field.key === 'catalog') return catalogField(template, values, field.default);
  if (field.key === 'topics') return textField({ ...field, name, value, optional: true, lines: 4 });
  if (OPTIONS[field.key]) {
    const options = OPTIONS[field.key].map((label, index) => ({ label, value: String(index) }));
    return selectField({ name, label: field.label, value: String(value), options });
  }
  if (field.type === 'integer') return numberField({ ...field, name, value, optional: !field.required && field.default === undefined });
  if (field.type === 'text') return textField({ ...field, name, value, optional: !field.required, lines: field.max > LONG_TEXT ? 3 : undefined });
  const fields = chosen.map((resident) => {
    const own = `${name}.${resident.id}`;
    return textField({ name: own, label: resident.name, value: values[own], max: field.max, optional: true });
  });
  return h('details', null, h('summary', null, field.label), h('p.field-help', null, field.help), h('div.world-roles', null, fields));
}

// { 'config.supply': 3, 'config.roles.res_1': '…' } becomes { supply: 3, roles: { res_1: '…' } }
export function readConfig(template, values) {
  const config = {};
  for (const { key, type } of template.config) {
    const name = `${CONFIG}${key}`;
    if (key === 'catalog') {
      const entries = readCatalog(template.id, values);
      if (entries) config.catalog = entries;
    } else if (key === 'topics' && values[name]) {
      config.topics = values[name].split(/\r?\n/).map((topic) => topic.trim()).filter(Boolean);
    } else if (type === 'resident_text') {
      const own = Object.entries(values).filter(([field]) => field.startsWith(`${name}.`));
      config[key] = Object.fromEntries(own.map(([field, text]) => [field.slice(name.length + 1), text]));
    } else if (values[name] !== undefined) config[key] = type === 'integer' ? Number(values[name]) : values[name];
  }
  return config;
}
