import type { PageItem } from './types';

const HISTORY_LIMIT = 100;

/** רשימת הדפים הנוכחית, הבחירה, והיסטוריה לביטול ולביצוע חוזר. */
export class Store {
  pages: readonly PageItem[] = [];
  selected = new Set<string>();
  private past: (readonly PageItem[])[] = [];
  private future: (readonly PageItem[])[] = [];
  private listeners = new Set<() => void>();

  subscribe(fn: () => void) {
    this.listeners.add(fn);
  }

  private emit() {
    const ids = new Set(this.pages.map((p) => p.id));
    for (const id of this.selected) if (!ids.has(id)) this.selected.delete(id);
    for (const fn of this.listeners) fn();
  }

  commit(pages: readonly PageItem[]) {
    this.past.push(this.pages);
    if (this.past.length > HISTORY_LIMIT) this.past.shift();
    this.future = [];
    this.pages = pages;
    this.emit();
  }

  reset() {
    this.pages = [];
    this.past = [];
    this.future = [];
    this.emit();
  }

  get canUndo() {
    return this.past.length > 0;
  }
  get canRedo() {
    return this.future.length > 0;
  }

  undo() {
    const prev = this.past.pop();
    if (!prev) return;
    this.future.push(this.pages);
    this.pages = prev;
    this.emit();
  }

  redo() {
    const next = this.future.pop();
    if (!next) return;
    this.past.push(this.pages);
    this.pages = next;
    this.emit();
  }

  toggle(id: string) {
    if (!this.selected.delete(id)) this.selected.add(id);
    this.emit();
  }

  select(ids: Iterable<string>) {
    this.selected = new Set(ids);
    this.emit();
  }

  get selectedPages() {
    return this.pages.filter((p) => this.selected.has(p.id));
  }
}

let counter = 0;
export const newId = (prefix: string) => `${prefix}${++counter}`;

export const rotate = (pages: readonly PageItem[], ids: ReadonlySet<string>) =>
  pages.map((p) => (ids.has(p.id) ? { ...p, rotation: (p.rotation + 90) % 360 } : p));

export const remove = (pages: readonly PageItem[], ids: ReadonlySet<string>) =>
  pages.filter((p) => !ids.has(p.id));

export const duplicate = (pages: readonly PageItem[], ids: ReadonlySet<string>) =>
  pages.flatMap((p) => (ids.has(p.id) ? [p, { ...p, id: newId('p') }] : [p]));

/** מזיז את הדפים שנבחרו צעד אחד: ‎-1 לכיוון תחילת הקובץ, ‎1 לכיוון סופו. */
export function shift(pages: readonly PageItem[], ids: ReadonlySet<string>, step: -1 | 1) {
  const out = [...pages];
  const order = out.map((_, i) => i);
  if (step === 1) order.reverse();
  for (const i of order) {
    const j = i + step;
    if (j < 0 || j >= out.length) continue;
    if (ids.has(out[i].id) && !ids.has(out[j].id)) [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** מוציא את הדפים שב-ids ומכניס אותם יחד לפני הדף beforeId (או בסוף, אם הוא null). */
export function moveBefore(
  pages: readonly PageItem[],
  ids: ReadonlySet<string>,
  beforeId: string | null,
) {
  const moving = pages.filter((p) => ids.has(p.id));
  const rest = pages.filter((p) => !ids.has(p.id));
  const at = beforeId === null ? rest.length : rest.findIndex((p) => p.id === beforeId);
  rest.splice(at < 0 ? rest.length : at, 0, ...moving);
  return rest;
}
