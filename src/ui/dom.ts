type Child = Node | string | null | undefined | false;
type Props = Record<string, unknown>;

/** יוצר אלמנט: h('button', { class: 'x', onclick: fn }, 'טקסט') */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value as EventListener);
    else if (value === true) el.setAttribute(key, '');
    else if (value !== false && value != null) el.setAttribute(key, String(value));
  }
  for (const c of children) if (c) el.append(c);
  return el;
}

const ICONS = {
  add: 'M12 5v14M5 12h14',
  scan: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M4 12h16',
  blank: 'M6 3h8l4 4v14H6zM14 3v4h4',
  all: 'M4 4h16v16H4zM8 12l3 3 5-6',
  edit: 'M4 20l1-5L16 4l4 4L9 19zM13 7l4 4',
  rotate: 'M20 12a8 8 0 1 1-2.5-5.8M20 3v5h-5',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  extract: 'M12 15V4M8 8l4-4 4 4M5 13v7h14v-7',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5',
  undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  redo: 'M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3',
  close: 'M6 6l12 12M18 6L6 18',
  earlier: 'M9 6l6 6-6 6',
  later: 'M15 6l-6 6 6 6',
  pen: 'M3 19c4-9 6-11 7-8s-3 8 0 7 4-6 6-5-1 5 5 4',
  marker: 'M8 14l8-10 4 3-8 10zM8 14l4 3-2 2H6zM3 22h18',
  text: 'M5 6V4h14v2M12 4v16M9 20h6',
  cover: 'M4 6h16v12H4zM4 13l7-7M7 18L19 6M14 18l6-6',
  erase: 'M9 20l-5-5L14 5l6 6-9 9zM9 10l6 6M9 20h11',
};
export type IconName = keyof typeof ICONS;

export function icon(name: IconName) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}

export const iconButton = (name: IconName, label: string, onclick: () => void) =>
  h('button', { type: 'button', class: 'icon-button', 'aria-label': label, title: label, onclick }, icon(name));

export const toolButton = (name: IconName, label: string, onclick: () => void) =>
  h('button', { type: 'button', class: 'tool', onclick }, h('span', { class: 'tool-icon', 'aria-hidden': 'true' }, icon(name)), h('span', {}, label));

let toastTimer = 0;
export function toast(message: string) {
  document.querySelector('.toast')?.remove();
  clearTimeout(toastTimer);
  const el = h('div', { class: 'toast', role: 'status' }, message);
  (document.querySelector('dialog[open]') ?? document.body).append(el);
  toastTimer = window.setTimeout(() => el.remove(), 4500);
}

/** מציג חלון ומחזיר את ערך הכפתור שנלחץ. חזרה או לחיצה על "ביטול" מחזירות מחרוזת ריקה. */
export function openDialog(...children: Child[]) {
  const form = h('form', { method: 'dialog' }, ...children);
  const dialog = h('dialog', { class: 'metal-card' }, form);
  document.body.append(dialog);
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise<string>((resolve) => {
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(dialog.returnValue);
    });
  });
}

/** חוסם את המסך בזמן פעולה ארוכה. */
export async function busy<T>(message: string, work: () => Promise<T>): Promise<T> {
  const el = h(
    'div',
    { class: 'busy', role: 'status' },
    h('div', { class: 'busy-card metal-card' }, h('div', { class: 'spinner' }), h('p', {}, message)),
  );
  document.body.append(el);
  // נותן לדפדפן לצייר את ההודעה לפני שהעבודה מתחילה
  await new Promise((r) => setTimeout(r, 30));
  try {
    return await work();
  } finally {
    el.remove();
  }
}
