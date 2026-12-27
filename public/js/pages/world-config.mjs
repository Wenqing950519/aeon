// The settings of a template, built from what the API says about them.
import { numberField, textField } from '../forms.mjs';
import { h } from '../ui.mjs';

const CONFIG = 'config.';
const LONG_TEXT = 100;

export function configField(field, chosen, values) {
  const name = `${CONFIG}${field.key}`;
  const value = values[name] ?? field.default;
  if (field.type === 'integer') return numberField({ ...field, name, value });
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
    if (type === 'resident_text') {
      const own = Object.entries(values).filter(([field]) => field.startsWith(`${name}.`));
      config[key] = Object.fromEntries(own.map(([field, text]) => [field.slice(name.length + 1), text]));
    } else if (values[name] !== undefined) config[key] = values[name];
  }
  return config;
}
