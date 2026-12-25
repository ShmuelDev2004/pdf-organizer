import { hitTest, drawMarks, textSize } from '../pdf/marks';
import { renderPage, viewportOf } from '../pdf/sources';
import type { Cover, Mark, PageItem, Pt, TextMark } from '../types';
import { h, iconButton, openDialog, toast, toolButton, type IconName } from './dom';

type Tool = 'pen' | 'marker' | 'text' | 'cover' | 'erase';
interface Style {
  color: string;
  size: number;
}

const INK = ['#16211f', '#1746a2', '#c22f25', '#0b6b5d', '#ffffff'];
const HIGHLIGHT = ['#ffd400', '#7ee081', '#ff9ec7', '#7cc7ff', '#ffad42'];
const COLOR_NAMES: Record<string, string> = {
  '#16211f': 'שחור',
  '#1746a2': 'כחול',
  '#c22f25': 'אדום',
  '#0b6b5d': 'ירוק',
  '#ffffff': 'לבן',
  '#ffd400': 'צהוב',
  '#7ee081': 'ירוק בהיר',
  '#ff9ec7': 'ורוד',
  '#7cc7ff': 'תכלת',
  '#ffad42': 'כתום',
};
const TOOLS: { id: Tool; icon: IconName; label: string; hint: string; range?: [number, number]; colors?: string[] }[] = [
  { id: 'pen', icon: 'pen', label: 'עט', hint: 'ציירו או חתמו עם האצבע', range: [1, 12], colors: INK },
  { id: 'marker', icon: 'marker', label: 'מדגיש', hint: 'העבירו את האצבע על השורה', range: [8, 32], colors: HIGHLIGHT },
  { id: 'text', icon: 'text', label: 'טקסט', hint: 'הקישו במקום שבו הטקסט יופיע', range: [8, 60], colors: INK },
  { id: 'cover', icon: 'cover', label: 'כיסוי', hint: 'כיסוי לבן בלבד: התוכן שמתחתיו נשאר בקובץ' },
  { id: 'erase', icon: 'erase', label: 'מחק', hint: 'הקישו על סימון שהוספתם כדי להסיר אותו' },
];

// נשמר בין פתיחות של העורך, כדי שהכלי והצבע האחרונים יישארו
let tool: Tool = 'pen';
const styles: Record<'pen' | 'marker' | 'text', Style> = {
  pen: { color: INK[1], size: 2 },
  marker: { color: HIGHLIGHT[0], size: 16 },
  text: { color: INK[0], size: 16 },
};

const MAX_ZOOM = 5;
const MAX_PIXELS = 12e6;

export interface Editor {
  close(): void;
}

/** עורך דף במסך מלא. onDone מקבל את הסימונים כשהמשתמש מסיים. */
export async function openEditor(item: PageItem, title: string, onDone: (marks: readonly Mark[]) => void): Promise<Editor> {
  let marks = item.marks;
  const history: (readonly Mark[])[] = [];
  let active = -1; // הטקסט שהצבע והגודל חלים עליו

  const unit = await viewportOf(item, 1);
  await document.fonts.load('20px "Assistant Variable"', 'א');

  // --- מבנה המסך ---
  const base = h('div', { class: 'layer' });
  const overlay = h('canvas', { class: 'layer' });
  const stage = h('div', { class: 'stage' }, base, overlay);
  const area = h('div', { class: 'canvas-area' }, stage);
  const undoButton = iconButton('undo', 'ביטול הפעולה האחרונה', undo);
  const hint = h('p', { class: 'hint' });
  const colors = h('div', { class: 'swatches', role: 'group', 'aria-label': 'צבע' });
  const range = h('input', { type: 'range', step: '1', oninput: onSize, onchange: () => (sizing = false) });
  const options = h('div', { class: 'options' }, colors, range);
  const toolButtons = TOOLS.map((t) => toolButton(t.icon, t.label, () => setTool(t.id)));
  const root = h(
    'section',
    { class: 'editor', 'aria-label': title },
    h(
      'header',
      { class: 'bar' },
      h('button', { type: 'button', class: 'primary btn-metallic-base btn-sapphire', onclick: close }, 'סיום'),
      h('h1', {}, title),
      undoButton,
    ),
    area,
    h('footer', { class: 'editor-footer' }, hint, options, h('div', { class: 'tools' }, ...toolButtons)),
  );
  document.body.append(root);

  // --- תצוגה וזום ---
  let fit = { width: 0, height: 0 };
  let zoom = { k: 1, x: 0, y: 0 };
  let renderJob = 0;

  function layout() {
    const box = area.getBoundingClientRect();
    const scale = Math.min((box.width - 24) / unit.width, (box.height - 24) / unit.height);
    fit = { width: unit.width * scale, height: unit.height * scale };
    stage.style.width = `${fit.width}px`;
    stage.style.height = `${fit.height}px`;
    applyZoom();
    void renderBase();
  }

  function applyZoom() {
    zoom.k = Math.max(1, Math.min(MAX_ZOOM, zoom.k));
    const limit = (size: number) => ((zoom.k - 1) * size) / 2;
    zoom.x = Math.max(-limit(fit.width), Math.min(limit(fit.width), zoom.x));
    zoom.y = Math.max(-limit(fit.height), Math.min(limit(fit.height), zoom.y));
    stage.style.transform = `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.k})`;
  }

  const pixelWidth = () =>
    Math.min(fit.width * devicePixelRatio * zoom.k, Math.sqrt((MAX_PIXELS * unit.width) / unit.height));

  async function renderBase() {
    const job = ++renderJob;
    const width = pixelWidth();
    overlay.width = Math.round(width);
    overlay.height = Math.round((width * unit.height) / unit.width);
    paint();
    try {
      const canvas = await renderPage(item, width, false);
      if (job === renderJob) base.replaceChildren(canvas);
    } catch {
      if (job === renderJob) toast('אי אפשר להציג את הדף הזה');
    }
  }

  let frame = 0;
  let draft: Mark | null = null;
  let viewport = unit;
  function paint() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const ctx = overlay.getContext('2d')!;
      ctx.clearRect(0, 0, overlay.width, overlay.height);
      ctx.setLineDash([]); // הקיווקוו של הסימונים נשאר מהציור הקודם
      viewport = unit.clone({ scale: overlay.width / unit.width });
      drawMarks(ctx, draft ? [...marks, draft] : marks, viewport);
      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = (1.5 * overlay.width) / fit.width / zoom.k;
      ctx.setLineDash([ctx.lineWidth * 4, ctx.lineWidth * 3]);
      const m = marks[active];
      if (tool === 'text' && m?.kind === 'text') outlineText(ctx, m);
      // כיסוי לבן על דף לבן לא נראה, לכן מסמנים את גבולותיו בזמן העבודה
      if (tool === 'cover' || tool === 'erase') {
        for (const c of draft ? [...marks, draft] : marks) if (c.kind === 'cover') outlineCover(ctx, c);
      }
    });
  }

  function outlineText(ctx: CanvasRenderingContext2D, m: TextMark) {
    const [x, y] = viewport.convertToViewportPoint(...m.center);
    const { width, height } = textSize(m);
    const s = viewport.scale;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(((viewport.rotation - m.angle) * Math.PI) / 180);
    ctx.strokeRect((-width / 2) * s, (-height / 2) * s, width * s, height * s);
    ctx.restore();
  }

  function outlineCover(ctx: CanvasRenderingContext2D, m: Cover) {
    const [x1, y1] = viewport.convertToViewportPoint(...m.from);
    const [x2, y2] = viewport.convertToViewportPoint(...m.to);
    ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
  }

  // --- שינויים ---
  function change(next: readonly Mark[]) {
    history.push(marks);
    marks = next;
    refresh();
  }
  function undo() {
    const prev = history.pop();
    if (!prev) return;
    marks = prev;
    active = -1;
    refresh();
  }
  const replaceAt = (i: number, mark: Mark) => marks.map((m, j) => (j === i ? mark : m));

  function refresh() {
    undoButton.disabled = history.length === 0;
    const info = TOOLS.find((t) => t.id === tool)!;
    toolButtons.forEach((b, i) => b.setAttribute('aria-pressed', String(TOOLS[i].id === tool)));
    hint.textContent = info.hint;
    hint.classList.toggle('warning', tool === 'cover');
    // נשאר במקומו גם כשאין אפשרויות, כדי שהדף לא יזוז כשמחליפים כלי
    options.style.visibility = info.range ? 'visible' : 'hidden';
    if (info.range) {
      const style = styles[tool as keyof typeof styles];
      range.min = String(info.range[0]);
      range.max = String(info.range[1]);
      range.value = String(style.size);
      range.setAttribute('aria-label', tool === 'text' ? 'גודל הטקסט' : 'עובי הקו');
      colors.replaceChildren(
        ...info.colors!.map((c) => {
          const b = h('button', {
            type: 'button',
            class: 'swatch',
            'aria-label': COLOR_NAMES[c],
            'aria-pressed': String(c === style.color),
            onclick: () => onColor(c),
          });
          b.style.setProperty('--c', c);
          return b;
        }),
      );
    }
    paint();
  }

  function setTool(next: Tool) {
    tool = next;
    active = -1;
    refresh();
  }

  function onColor(color: string) {
    styles[tool as keyof typeof styles].color = color;
    const m = marks[active];
    if (tool === 'text' && m?.kind === 'text') change(replaceAt(active, { ...m, color }));
    else refresh();
  }

  let sizing = false;
  function onSize() {
    const size = Number(range.value);
    styles[tool as keyof typeof styles].size = size;
    const m = marks[active];
    if (tool !== 'text' || m?.kind !== 'text') return;
    // גרירה אחת של הסרגל היא פעולה אחת לביטול
    if (!sizing) history.push(marks);
    sizing = true;
    marks = replaceAt(active, { ...m, size });
    undoButton.disabled = false;
    paint();
  }

  // --- מגע ---
  const pointers = new Map<number, Pt>();
  let gesture: { moved: boolean; start: Pt; from: Pt; before: readonly Mark[]; grabbed: number } | null = null;
  let pinch: { dist: number; mid: Pt; zoom: typeof zoom } | null = null;

  const toPage = (x: number, y: number): Pt => {
    const box = overlay.getBoundingClientRect();
    return unit.convertToPdfPoint(
      ((x - box.left) / box.width) * unit.width,
      ((y - box.top) / box.height) * unit.height,
    ) as Pt;
  };
  /** כמה יחידות דף יש ב-n פיקסלים על המסך. */
  const reach = (n: number) => (n * unit.width) / (fit.width * zoom.k);
  const pinchState = () => {
    const [a, b] = [...pointers.values()];
    return { dist: Math.hypot(a[0] - b[0], a[1] - b[1]), mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as Pt };
  };

  function cancelGesture() {
    if (gesture) marks = gesture.before;
    gesture = null;
    draft = null;
    refresh();
  }

  area.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    area.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
    if (pointers.size === 2) {
      cancelGesture();
      pinch = { ...pinchState(), zoom: { ...zoom } };
    }
    if (pointers.size > 1) return;
    const p = toPage(e.clientX, e.clientY);
    gesture = { moved: false, start: [e.clientX, e.clientY], from: p, before: marks, grabbed: -1 };
    if (tool === 'pen' || tool === 'marker') {
      draft = { kind: tool, color: styles[tool].color, width: styles[tool].size, points: [p] };
      paint();
    } else if (tool === 'text') {
      gesture.grabbed = hitTest(marks, p, reach(8), 'text');
      active = gesture.grabbed;
      const m = marks[active];
      if (m?.kind === 'text') styles.text = { color: m.color, size: m.size };
      refresh();
    } else if (tool === 'erase') eraseAt(p);
  });

  area.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
    if (pinch && pointers.size >= 2) {
      const now = pinchState();
      const box = area.getBoundingClientRect();
      const center: Pt = [box.left + box.width / 2, box.top + box.height / 2];
      const k = Math.max(1, Math.min(MAX_ZOOM, (pinch.zoom.k * now.dist) / pinch.dist));
      const ratio = k / pinch.zoom.k;
      zoom = {
        k,
        x: now.mid[0] - center[0] - (pinch.mid[0] - center[0] - pinch.zoom.x) * ratio,
        y: now.mid[1] - center[1] - (pinch.mid[1] - center[1] - pinch.zoom.y) * ratio,
      };
      applyZoom();
      return;
    }
    if (!gesture) return;
    const events = e.getCoalescedEvents?.() ?? [];
    const points = (events.length ? events : [e]).map((v) => toPage(v.clientX, v.clientY));
    const p = points[points.length - 1];
    if (Math.hypot(e.clientX - gesture.start[0], e.clientY - gesture.start[1]) > 6) gesture.moved = true;
    if (draft && (draft.kind === 'pen' || draft.kind === 'marker')) {
      draft = { ...draft, points: [...draft.points, ...points] };
    } else if (tool === 'cover' && gesture.moved) {
      draft = { kind: 'cover', from: gesture.from, to: p };
    } else if (tool === 'erase') {
      points.forEach(eraseAt);
    } else if (tool === 'text' && gesture.grabbed >= 0 && gesture.moved) {
      const m = gesture.before[gesture.grabbed] as TextMark;
      const center: Pt = [m.center[0] + p[0] - gesture.from[0], m.center[1] + p[1] - gesture.from[1]];
      marks = gesture.before.map((x, i) => (i === gesture!.grabbed ? { ...m, center } : x));
    }
    paint();
  });

  const lift = (e: PointerEvent) => {
    if (!pointers.delete(e.pointerId)) return;
    if (pinch) {
      // הזום מסתיים רק כשכל האצבעות עזבו, כדי שלא יישאר קו מהאצבע השנייה
      if (pointers.size === 0) {
        pinch = null;
        void renderBase();
      }
      return;
    }
    const g = gesture;
    if (!g) return;
    if (e.type === 'pointercancel') return cancelGesture();
    gesture = null;
    if (draft) {
      const done = draft;
      draft = null;
      change([...marks, done]);
    } else if (marks !== g.before) {
      history.push(g.before);
      refresh();
    } else if (tool === 'text' && !g.moved) {
      void (g.grabbed >= 0 ? editText(g.grabbed) : addText(g.from));
    }
  };
  area.addEventListener('pointerup', lift);
  area.addEventListener('pointercancel', lift);

  function eraseAt(p: Pt) {
    const i = hitTest(marks, p, reach(10));
    if (i < 0) return;
    marks = marks.filter((_, j) => j !== i);
    paint();
  }

  // --- טקסט ---
  async function askText(value: string) {
    const input = h('textarea', { class: 'input-metal', rows: '3', dir: 'auto', 'aria-label': 'הטקסט', autofocus: true });
    input.value = value;
    const answer = await openDialog(
      h('h2', {}, value ? 'עריכת טקסט' : 'הוספת טקסט'),
      input,
      h(
        'div',
        { class: 'dialog-actions' },
        h('button', { value: '', class: 'btn-metallic-base btn-titanium' }, 'ביטול'),
        h('button', { value: 'ok', class: 'primary btn-metallic-base btn-sapphire' }, value ? 'עדכון' : 'הוספה'),
      ),
    );
    return answer === 'ok' ? input.value.trim() : null;
  }

  async function addText(center: Pt) {
    const text = await askText('');
    if (!text) return;
    active = marks.length;
    change([...marks, { kind: 'text', text, ...styles.text, center, angle: unit.rotation }]);
  }

  async function editText(i: number) {
    const m = marks[i] as TextMark;
    const text = await askText(m.text);
    if (text === null || text === m.text) return;
    if (!text) active = -1;
    change(text ? replaceAt(i, { ...m, text }) : marks.filter((_, j) => j !== i));
  }

  // --- סגירה ---
  const resize = new ResizeObserver(layout);
  resize.observe(area);
  function close() {
    resize.disconnect();
    root.remove();
    if (marks !== item.marks) onDone(marks);
  }
  refresh();
  return { close };
}
