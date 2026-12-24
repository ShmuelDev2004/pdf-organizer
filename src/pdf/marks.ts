import type { Mark, Pt, TextMark } from '../types';
import { MARKER_OPACITY, type TextRasterizer } from './export';

/** החלק מ-PageViewport של pdf.js שנחוץ לציור. */
export interface View {
  scale: number;
  rotation: number;
  convertToViewportPoint(x: number, y: number): number[];
  convertToPdfPoint(x: number, y: number): number[];
}

const FONT = '"Assistant Variable", sans-serif';
const LINE_HEIGHT = 1.3;
const measureCtx = () => (cachedCtx ??= document.createElement('canvas').getContext('2d')!);
let cachedCtx: CanvasRenderingContext2D | undefined;

const isRtl = (text: string) => {
  const strong = text.match(/[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Latin}]/u);
  return !strong || !/\p{Script=Latin}/u.test(strong[0]);
};

/** מידות הטקסט ביחידות של הדף. */
export function textSize(mark: TextMark) {
  const ctx = measureCtx();
  ctx.font = `100px ${FONT}`;
  const lines = mark.text.split('\n');
  const widest = Math.max(...lines.map((l) => ctx.measureText(l).width));
  return {
    width: (widest * mark.size) / 100 + mark.size * 0.2,
    height: lines.length * mark.size * LINE_HEIGHT,
  };
}

/** מצייר את הטקסט כשמרכזו בנקודת האפס, ביחידות של הדף. */
function paintText(ctx: CanvasRenderingContext2D, mark: TextMark) {
  const { width, height } = textSize(mark);
  const rtl = isRtl(mark.text);
  ctx.font = `${mark.size}px ${FONT}`;
  ctx.fillStyle = mark.color;
  ctx.direction = rtl ? 'rtl' : 'ltr';
  ctx.textAlign = rtl ? 'right' : 'left';
  ctx.textBaseline = 'middle';
  const x = (rtl ? 1 : -1) * (width / 2 - mark.size * 0.1);
  mark.text.split('\n').forEach((line, i) => {
    ctx.fillText(line, x, -height / 2 + (i + 0.5) * mark.size * LINE_HEIGHT);
  });
}

export function drawMarks(ctx: CanvasRenderingContext2D, marks: readonly Mark[], view: View) {
  const at = (p: Pt) => view.convertToViewportPoint(p[0], p[1]) as Pt;
  for (const mark of marks) {
    ctx.save();
    if (mark.kind === 'cover') {
      const [x1, y1] = at(mark.from);
      const [x2, y2] = at(mark.to);
      ctx.fillStyle = '#fff';
      ctx.fillRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
    } else if (mark.kind === 'text') {
      const [x, y] = at(mark.center);
      ctx.translate(x, y);
      ctx.rotate(((view.rotation - mark.angle) * Math.PI) / 180);
      ctx.scale(view.scale, view.scale);
      paintText(ctx, mark);
    } else if (mark.points.length) {
      if (mark.kind === 'marker') {
        ctx.globalAlpha = MARKER_OPACITY;
        ctx.globalCompositeOperation = 'multiply';
      }
      ctx.strokeStyle = mark.color;
      ctx.lineWidth = mark.width * view.scale;
      ctx.lineCap = ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(...at(mark.points[0]));
      for (const p of mark.points.length > 1 ? mark.points.slice(1) : mark.points) ctx.lineTo(...at(p));
      ctx.stroke();
    }
    ctx.restore();
  }
}

export const rasterizeText: TextRasterizer = async (mark) => {
  await document.fonts.load(`20px ${FONT}`, mark.text);
  const { width, height } = textSize(mark);
  const scale = Math.min(4, 4000 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.scale(scale, scale);
  paintText(ctx, mark);
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
  if (!blob) throw new Error('text rasterization failed');
  return { png: new Uint8Array(await blob.arrayBuffer()), width, height };
};

const segmentDistance = (p: Pt, a: Pt, b: Pt) => {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
};

/** האינדקס של הסימון העליון שנמצא בנקודה, או ‎-1. */
export function hitTest(marks: readonly Mark[], p: Pt, tolerance: number, only?: Mark['kind']) {
  for (let i = marks.length - 1; i >= 0; i--) {
    const m = marks[i];
    if (only && m.kind !== only) continue;
    if (m.kind === 'cover') {
      const inside = (axis: 0 | 1) =>
        p[axis] >= Math.min(m.from[axis], m.to[axis]) && p[axis] <= Math.max(m.from[axis], m.to[axis]);
      if (inside(0) && inside(1)) return i;
    } else if (m.kind === 'text') {
      const { width, height } = textSize(m);
      const a = (-m.angle * Math.PI) / 180;
      const dx = p[0] - m.center[0];
      const dy = p[1] - m.center[1];
      const x = dx * Math.cos(a) - dy * Math.sin(a);
      const y = dx * Math.sin(a) + dy * Math.cos(a);
      if (Math.abs(x) <= width / 2 + tolerance && Math.abs(y) <= height / 2 + tolerance) return i;
    } else {
      const pts = m.points;
      const reach = m.width / 2 + tolerance;
      if (pts.some((q, j) => segmentDistance(p, pts[Math.max(0, j - 1)], q) <= reach)) return i;
    }
  }
  return -1;
}
