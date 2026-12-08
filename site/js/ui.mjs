export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value);
  }
  node.append(...children.flat().filter(child => child != null));
  return node;
}
export const link = (label, href, style) => el('a', style ? { href, class: style } : { href }, label);
export const button = (label, fn, style = '') => el('button', { type: 'button', onclick: fn, class: style }, label);
export const title = label => el('h1', {}, label);
export const heading = label => el('h2', {}, label);
export const note = label => el('p', { class: 'muted' }, label);
export const card = (...children) => el('section', { class: 'card' }, ...children);
export const actions = (...children) => el('div', { class: 'actions' }, ...children);
export const labeled = (label, field) => el('label', {}, label, field);
export const errorBox = () => el('p', { class: 'error', role: 'alert' });
export const message = (box, error) => { box.textContent = error?.message ?? ''; };
export const primary = 'button primary';
export function select(label, name, choices, value) {
  const field = el('select', { name }, Object.entries(choices).map(([value, text]) => el('option', { value }, text)));
  if (value !== undefined) field.value = value;
  return labeled(label, field);
}

export function formFields(fields, values = {}, { copy = false } = {}) {
  return Object.entries(fields).map(([key, label]) => {
    const field = el('textarea', { name: key, rows: '2' });
    field.value = values[key] ?? '';
    if (key === 'name') field.setAttribute('aria-required', 'true');
    if (!copy) return labeled(label, field);
    const result = el('small', { role: 'status' });
    return el('div', {}, labeled(label, field), actions(button(label + 'をコピー', async () => {
      if (!await copyText(field.value, result)) {
        field.focus();
        field.select();
      }
    }), result));
  });
}


export async function copyText(value, result) {
  try {
    if (!value) throw new Error('コピーする内容を入力してください。');
    if (!navigator.clipboard?.writeText) throw new Error('このブラウザでクリップボードを使用できません。');
    await navigator.clipboard.writeText(value);
    result.textContent = 'コピーしました。';
  } catch (error) {
    result.textContent = error.message + ' 必要に応じて内容を選択し、手動でコピーしてください。';
    return false;
  }
  return true;
}
