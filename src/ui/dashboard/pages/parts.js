import { clock } from '../../shared/format.js';
import { icon } from '../../shared/icons.js';
import { serverChoice } from '../../shared/playback.js';
import { h } from '../dom.js';

export const T = key => h('span', { 'data-t': key });
export const unitOf = t => t('times', { n: '' }).trim();
export const modeKey = config => ({ auto: 'automatic', default: 'biliDefault' })[serverChoice(config)] || 'fixedGroup';

let groups = 0;
export function segmented(options, onPick, label) {
  const name = 'seg' + ++groups;
  const node = h('div.seg', { role: 'radiogroup', 'data-t-label': label });
  const inputs = options.map(([value, caption]) => {
    const input = h('input', { type: 'radio', name, value, onchange: () => input.checked && onPick(value) });
    node.append(h('label', input, typeof caption === 'string' ? T(caption) : h('span', caption.text)));
    return input;
  });
  return { node, set(value) { for (const input of inputs) input.checked = input.value === value; } };
}
export function toggle(label, onPick) {
  const input = h('input.switch', { type: 'checkbox', role: 'switch', 'data-t-label': label, onchange: () => onPick(input.checked) });
  return input;
}
export function line(key, control, detail) {
  const words = detail ? h('div', h('b', { 'data-t': key }), h('small', { 'data-t': detail })) : h('b', { 'data-t': key });
  return h('div.line', words, control);
}

export function serverSelect(app) {
  const select = h('select', { 'data-t-label': 'server', onchange: () => app.choose(select.value) });
  const node = h('span.select', select);
  node.insertAdjacentHTML('beforeend', icon('down'));
  let key = '';
  function render(value, disabled = false) {
    select.disabled = disabled;
    const hosts = app.hosts(), next = JSON.stringify([hosts, app.lang]);
    if (next !== key) {
      key = next;
      const group = h('optgroup', { label: app.t('fixedGroup') }, hosts.map(host => h('option', { value: host }, app.name(host))));
      select.replaceChildren(h('option', { value: 'auto' }, app.t('automatic')), h('option', { value: 'default' }, app.t('biliDefault')), group);
    }
    if (select.value !== value) select.value = value;
  }
  return { node, render };
}

export function eventRow(row, category, kind) {
  const chip = { playback: '.p', problem: '.e' }[row.category] || '';
  return h('div.' + kind + (row.category === 'problem' ? '.bad' : ''), { role: 'listitem' },
    h('time', clock(row.at)), h('span.cat' + chip, category), h('b.ti', row.title), h('span.de', row.detail));
}
