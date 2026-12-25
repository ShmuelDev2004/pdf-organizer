import { detectPage } from '../scan/detect';
import { type Quad, isConvex, scaleQuad, shrink } from '../scan/geometry';
import { type Filter, type Raster, enhance, flatten } from '../scan/image';
import type { Pt } from '../types';
import { busy, h, iconButton, toast } from './dom';

const DETECT_SIDE = 320;
const LOUPE = 116;
const LOUPE_ZOOM = 2.5;
const CORNER_NAMES = ['שמאלית עליונה', 'ימנית עליונה', 'ימנית תחתונה', 'שמאלית תחתונה'];
const FILTERS: { id: Filter; label: string }[] = [
  { id: 'color', label: 'צבע נקי' },
  { id: 'bw', label: 'שחור־לבן' },
  { id: 'photo', label: 'מקורי' },
];

// נשמר בין דפים, כדי שמסמך שלם ייסרק באותו מראה
let filter: Filter = 'color';

export interface Scanner {
  /** כפתור החזרה של הטלפון. */
  back(): void;
  close(): void;
}

interface Events {
  onDone(page: HTMLCanvasElement, another: boolean): void;
  onRetake(): void;
  onClose(): void;
}

/** שני שלבים: כיוון הפינות על הצילום, ואז בחירת המראה של הדף המיושר. */
export function openScanner(photo: HTMLCanvasElement, events: Events): Scanner {
  const { width, height } = photo;
  const found = detect(photo);
  let quad = found ?? inset(width, height);

  const root = h('section', { class: 'editor', 'aria-label': 'סריקת מסמך' });
  document.body.append(root);
  let step: 'crop' | 'result' = 'crop';
  const resize = new ResizeObserver(layout);

  function close() {
    resize.disconnect();
    root.remove();
    // משחרר מיד את הזיכרון של הצילום, ולא רק כשהדפדפן יחליט
    photo.width = photo.height = 0;
    events.onClose();
  }

  // --- שלב 1: פינות ---
  const outline = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const polygon = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
  outline.setAttribute('viewBox', `0 0 ${width} ${height}`);
  outline.setAttribute('aria-hidden', 'true');
  outline.append(polygon);
  const handles = CORNER_NAMES.map((name, i) =>
    h('button', {
      type: 'button',
      class: 'corner',
      'aria-label': `פינה ${name}`,
      onkeydown: (e: KeyboardEvent) => nudge(e, i),
    }),
  );
  const loupe = h('canvas', { class: 'loupe', width: LOUPE * 2, height: LOUPE * 2, hidden: true });
  const frame = h('div', { class: 'scan-frame' }, photo, outline, ...handles);
  const area = h('div', { class: 'scan-area' }, frame, loupe);

  let scale = 1;
  function layout() {
    const box = area.getBoundingClientRect();
    if (!box.width || !box.height) return;
    // שוליים, כדי שאפשר יהיה לתפוס גם פינה שנמצאת בקצה הצילום
    scale = Math.min((box.width - 48) / width, (box.height - 48) / height);
    frame.style.width = `${width * scale}px`;
    frame.style.height = `${height * scale}px`;
    frame.style.left = `${(box.width - width * scale) / 2}px`;
    frame.style.top = `${(box.height - height * scale) / 2}px`;
    place();
  }

  function place() {
    polygon.setAttribute('points', quad.map((p) => p.join(',')).join(' '));
    quad.forEach(([x, y], i) => {
      handles[i].style.left = `${x * scale}px`;
      handles[i].style.top = `${y * scale}px`;
    });
  }

  function move(i: number, to: Pt) {
    const next = [...quad] as Quad;
    next[i] = [Math.max(0, Math.min(width, to[0])), Math.max(0, Math.min(height, to[1]))];
    if (!isConvex(next)) return;
    quad = next;
    place();
  }

  function nudge(e: KeyboardEvent, i: number) {
    const step = Math.max(width, height) / 200;
    const by: Record<string, Pt> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const d = by[e.key];
    if (!d) return;
    e.preventDefault();
    move(i, [quad[i][0] + d[0], quad[i][1] + d[1]]);
  }

  let drag: { corner: number; id: number; offset: Pt } | null = null;
  area.addEventListener('pointerdown', (e) => {
    if (drag || e.button !== 0) return;
    const box = frame.getBoundingClientRect();
    const p: Pt = [(e.clientX - box.left) / scale, (e.clientY - box.top) / scale];
    const gaps = quad.map((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) * scale);
    const corner = gaps.indexOf(Math.min(...gaps));
    if (gaps[corner] > 64) return;
    area.setPointerCapture(e.pointerId);
    drag = { corner, id: e.pointerId, offset: [quad[corner][0] - p[0], quad[corner][1] - p[1]] };
    magnify(corner);
  });
  area.addEventListener('pointermove', (e) => {
    if (e.pointerId !== drag?.id) return;
    const box = frame.getBoundingClientRect();
    move(drag.corner, [
      (e.clientX - box.left) / scale + drag.offset[0],
      (e.clientY - box.top) / scale + drag.offset[1],
    ]);
    magnify(drag.corner);
  });
  const release = (e: PointerEvent) => {
    if (e.pointerId !== drag?.id) return;
    drag = null;
    loupe.hidden = true;
  };
  area.addEventListener('pointerup', release);
  area.addEventListener('pointercancel', release);

  /** זכוכית מגדלת בצד הנגדי, כי האצבע מסתירה את הפינה. */
  function magnify(corner: number) {
    const [x, y] = quad[corner];
    loupe.hidden = false;
    loupe.style.left = x < width / 2 ? 'auto' : '10px';
    loupe.style.right = x < width / 2 ? '10px' : 'auto';
    const ctx = loupe.getContext('2d')!;
    const size = loupe.width;
    const span = LOUPE / (scale * LOUPE_ZOOM);
    ctx.fillStyle = '#05070b';
    ctx.fillRect(0, 0, size, size);
    ctx.save();
    ctx.scale(size / span, size / span);
    ctx.translate(span / 2 - x, span / 2 - y);
    ctx.drawImage(photo, 0, 0);
    ctx.strokeStyle = '#60a5fa';
    ctx.lineWidth = (3 * span) / LOUPE;
    ctx.beginPath();
    quad.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p)));
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  }

  function showCrop() {
    step = 'crop';
    root.replaceChildren(
      h(
        'header',
        { class: 'bar' },
        iconButton('close', 'ביטול הסריקה', close),
        h('h1', {}, 'כיוון הפינות'),
      ),
      area,
      h(
        'footer',
        { class: 'editor-footer' },
        h(
          'p',
          { class: 'hint' },
          found ? 'גררו את הפינות אם צריך לדייק' : 'הדף לא זוהה. גררו את הפינות אל קצות הדף',
        ),
        h(
          'div',
          { class: 'scan-actions' },
          h('button', { type: 'button', class: 'secondary btn-metallic-base btn-titanium', onclick: () => events.onRetake() }, 'צילום מחדש'),
          h('button', { type: 'button', class: 'primary btn-metallic-base btn-sapphire', onclick: () => void straighten() }, 'המשך'),
        ),
      ),
    );
    layout();
  }

  // --- שלב 2: התוצאה ---
  let flat: Raster | null = null;
  const result = h('canvas', { class: 'scan-result', role: 'img', 'aria-label': 'הדף הסרוק' });

  async function straighten() {
    try {
      await busy('מיישר את הדף…', async () => {
        const pixels = photo.getContext('2d')!.getImageData(0, 0, width, height);
        flat = flatten(pixels, quad);
        draw();
      });
    } catch (e) {
      console.error(e);
      toast('אין מספיק זיכרון פנוי לעיבוד הצילום.');
      return;
    }
    showResult();
  }

  function draw() {
    const page = enhance(flat!, filter);
    result.width = page.width;
    result.height = page.height;
    result.getContext('2d')!.putImageData(new ImageData(page.data as Uint8ClampedArray<ArrayBuffer>, page.width, page.height), 0, 0);
  }

  function showResult() {
    step = 'result';
    const choices = FILTERS.map((f) =>
      h('button', { type: 'button', 'aria-pressed': String(f.id === filter), onclick: () => void choose(f.id) }, f.label),
    );
    async function choose(next: Filter) {
      filter = next;
      choices.forEach((b, i) => b.setAttribute('aria-pressed', String(FILTERS[i].id === filter)));
      await busy('מעבד…', async () => draw());
    }
    root.replaceChildren(
      h(
        'header',
        { class: 'bar' },
        iconButton('earlier', 'חזרה לכיוון הפינות', showCrop),
        h('h1', {}, 'הדף הסרוק'),
      ),
      h('div', { class: 'scan-area' }, result),
      h(
        'footer',
        { class: 'editor-footer' },
        h('div', { class: 'segments', role: 'group', 'aria-label': 'מראה הדף' }, ...choices),
        h(
          'div',
          { class: 'scan-actions' },
          h('button', { type: 'button', class: 'secondary btn-metallic-base btn-titanium', onclick: () => finish(true) }, 'דף נוסף'),
          h('button', { type: 'button', class: 'primary btn-metallic-base btn-sapphire', onclick: () => finish(false) }, 'סיום'),
        ),
      ),
    );
  }

  function finish(another: boolean) {
    close();
    events.onDone(result, another);
  }

  showCrop();
  resize.observe(area);
  return { back: () => (step === 'result' ? showCrop() : close()), close };
}

function detect(photo: HTMLCanvasElement): Quad | null {
  const k = Math.min(1, DETECT_SIDE / Math.max(photo.width, photo.height));
  const small = document.createElement('canvas');
  small.width = Math.max(1, Math.round(photo.width * k));
  small.height = Math.max(1, Math.round(photo.height * k));
  const ctx = small.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(photo, 0, 0, small.width, small.height);
  const quad = detectPage(ctx.getImageData(0, 0, small.width, small.height));
  return quad && shrink(scaleQuad(quad, 1 / k), 0.008);
}

function inset(width: number, height: number): Quad {
  const m = 0.05 * Math.min(width, height);
  return [
    [m, m],
    [width - m, m],
    [width - m, height - m],
    [m, height - m],
  ];
}
