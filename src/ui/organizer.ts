import { renderPage } from '../pdf/sources';
import { type Store, moveBefore } from '../store';
import type { PageItem } from '../types';
import { h } from './dom';

const THUMB_WIDTH = 150;
const HOLD_MS = 280;
const SLOP = 10;
const EDGE = 90;

/** לוח הדפים: תמונות מוקטנות, בחירה בהקשה, וגרירה אחרי לחיצה ארוכה. */
export function createGrid(store: Store) {
  const grid = h('div', { class: 'grid', role: 'list' });
  const scroller = h('main', { class: 'scroller' }, grid);
  const cards = new Map<string, { el: HTMLElement; item: PageItem; rendered?: PageItem; url?: string }>();

  // --- ציור התמונות: רק מה שקרוב למסך, אחת אחרי השנייה ---
  const queue = new Set<string>();
  let working = false;
  const observer = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        const id = (e.target as HTMLElement).dataset.id!;
        if (e.isIntersecting) queue.add(id);
        else queue.delete(id);
      }
      void work();
    },
    { root: scroller, rootMargin: '400px 0px' },
  );

  async function work() {
    if (working) return;
    working = true;
    for (const id of queue) {
      queue.delete(id);
      const card = cards.get(id);
      if (!card || card.rendered === card.item) continue;
      const item = card.item;
      const holder = card.el.querySelector<HTMLElement>('.sheet')!;
      try {
        const canvas = await renderPage(item, THUMB_WIDTH * Math.min(devicePixelRatio, 2.5));
        const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.85));
        if (!blob || cards.get(id) !== card) continue;
        const img = h('img', { alt: '', draggable: 'false' });
        const url = URL.createObjectURL(blob);
        img.src = url;
        await img.decode();
        if (card.url) URL.revokeObjectURL(card.url);
        card.url = url;
        card.rendered = item;
        holder.replaceChildren(img);
        if (card.item !== item) queue.add(id);
      } catch {
        card.rendered = item;
        holder.replaceChildren(h('p', { class: 'sheet-error badge-ruby' }, 'אין תצוגה לדף הזה'));
      }
    }
    working = false;
  }

  function createCard(item: PageItem) {
    const el = h(
      'div',
      { class: 'card', role: 'listitem', 'data-id': item.id },
      h(
        'button',
        { type: 'button', class: 'pick metal-card', onclick: () => !justDragged && store.toggle(item.id) },
        h('span', { class: 'sheet' }),
        h('span', { class: 'number' }),
      ),
    );
    cards.set(item.id, { el, item });
    observer.observe(el);
    return el;
  }

  function sync() {
    if (dragging) return;
    const alive = new Set(store.pages.map((p) => p.id));
    for (const [id, card] of cards) {
      if (alive.has(id)) continue;
      observer.unobserve(card.el);
      if (card.url) URL.revokeObjectURL(card.url);
      card.el.remove();
      cards.delete(id);
      queue.delete(id);
    }
    store.pages.forEach((item, i) => {
      const el = cards.get(item.id)?.el ?? createCard(item);
      const card = cards.get(item.id)!;
      if (card.item !== item) {
        card.item = item;
        // צפייה מחדש גורמת למשקיף לדווח שוב אם הדף על המסך
        observer.unobserve(el);
        observer.observe(el);
      }
      if (grid.children[i] !== el) grid.insertBefore(el, grid.children[i] ?? null);
      const picked = store.selected.has(item.id);
      el.classList.toggle('selected', picked);
      const button = el.querySelector('.pick')!;
      button.setAttribute('aria-pressed', String(picked));
      button.setAttribute('aria-label', `דף ${i + 1}`);
      el.querySelector('.number')!.textContent = String(i + 1);
    });
  }

  // --- גרירה ---
  let dragging: { id: string; ids: Set<string>; ghost: HTMLElement; dx: number; dy: number } | null = null;
  let hold = 0;
  let start = { x: 0, y: 0 };
  let last = { x: 0, y: 0 };
  let justDragged = false;
  let scrollFrame = 0;

  grid.addEventListener('pointerdown', (e) => {
    const card = (e.target as HTMLElement).closest<HTMLElement>('.card');
    if (!card || !e.isPrimary || e.button !== 0) return;
    justDragged = false;
    start = last = { x: e.clientX, y: e.clientY };
    clearTimeout(hold);
    hold = window.setTimeout(() => lift(card), HOLD_MS);
  });

  function lift(card: HTMLElement) {
    const id = card.dataset.id!;
    const ids = store.selected.has(id) ? new Set(store.selected) : new Set([id]);
    const box = card.getBoundingClientRect();
    const ghost = card.cloneNode(true) as HTMLElement;
    ghost.classList.add('ghost');
    ghost.style.width = `${box.width}px`;
    if (ids.size > 1) ghost.append(h('span', { class: 'badge' }, String(ids.size)));
    document.body.append(ghost);
    dragging = { id, ids, ghost, dx: start.x - box.left, dy: start.y - box.top };
    for (const other of ids) cards.get(other)?.el.classList.add('lifted');
    navigator.vibrate?.(12);
    place();
    scrollFrame = requestAnimationFrame(autoScroll);
  }

  function place() {
    if (!dragging) return;
    const { ghost, dx, dy, id } = dragging;
    ghost.style.transform = `translate(${last.x - dx}px, ${last.y - dy}px) scale(1.05)`;
    const over = document.elementFromPoint(last.x, last.y)?.closest<HTMLElement>('.grid .card');
    if (!over || over.dataset.id === id) return;
    const box = over.getBoundingClientRect();
    const firstHalf = last.x > box.left + box.width / 2; // מימין לשמאל: החצי הימני הוא "לפני"
    grid.insertBefore(cards.get(id)!.el, firstHalf ? over : over.nextSibling);
  }

  function autoScroll() {
    if (!dragging) return;
    const box = scroller.getBoundingClientRect();
    const up = box.top + EDGE - last.y;
    const down = last.y - (box.bottom - EDGE);
    const speed = up > 0 ? -up : down > 0 ? down : 0;
    if (speed) {
      scroller.scrollTop += Math.max(-14, Math.min(14, speed / 5));
      place();
    }
    scrollFrame = requestAnimationFrame(autoScroll);
  }

  function drop(commit: boolean) {
    clearTimeout(hold);
    if (!dragging) return;
    const { id, ids, ghost } = dragging;
    cancelAnimationFrame(scrollFrame);
    ghost.remove();
    for (const other of ids) cards.get(other)?.el.classList.remove('lifted');
    let next = cards.get(id)!.el.nextElementSibling as HTMLElement | null;
    while (next && ids.has(next.dataset.id!)) next = next.nextElementSibling as HTMLElement | null;
    dragging = null;
    justDragged = true;
    const pages = moveBefore(store.pages, ids, next?.dataset.id ?? null);
    if (commit && pages.some((p, i) => p !== store.pages[i])) store.commit(pages);
    else sync();
  }

  window.addEventListener('pointermove', (e) => {
    if (!e.isPrimary) return;
    last = { x: e.clientX, y: e.clientY };
    if (dragging) place();
    else if (Math.hypot(last.x - start.x, last.y - start.y) > SLOP) clearTimeout(hold);
  });
  window.addEventListener('pointerup', (e) => e.isPrimary && drop(true));
  window.addEventListener('pointercancel', () => drop(false));
  // בזמן גרירה הדף לא נגלל יחד עם האצבע
  grid.addEventListener('touchmove', (e) => dragging && e.preventDefault(), { passive: false });
  grid.addEventListener('contextmenu', (e) => e.preventDefault());

  store.subscribe(sync);
  return scroller;
}
