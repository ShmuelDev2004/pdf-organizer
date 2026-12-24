import type { Pt } from '../types';

/** ארבע פינות לפי הסדר: שמאל למעלה, ימין למעלה, ימין למטה, שמאל למטה. */
export type Quad = [Pt, Pt, Pt, Pt];

const cross = (a: Pt, b: Pt, c: Pt) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
export const distance = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** קמור ומסודר עם כיוון השעון (כשציר y יורד), כלומר צלעותיו לא חוצות זו את זו. */
export const isConvex = (q: Quad) => q.every((p, i) => cross(p, q[(i + 1) % 4], q[(i + 2) % 4]) > 0);

export const area = (q: Quad) =>
  Math.abs(q.reduce((sum, p, i) => sum + p[0] * q[(i + 1) % 4][1] - q[(i + 1) % 4][0] * p[1], 0)) / 2;

export const scaleQuad = (q: Quad, k: number) => q.map(([x, y]) => [x * k, y * k]) as Quad;

/** מסדר ארבע נקודות עם כיוון השעון, כשהראשונה היא הקרובה לפינה השמאלית העליונה. */
export function orderCorners(points: Pt[]): Quad {
  const cx = points.reduce((s, p) => s + p[0], 0) / 4;
  const cy = points.reduce((s, p) => s + p[1], 0) / 4;
  const sorted = [...points].sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
  let first = 0;
  sorted.forEach((p, i) => {
    if (p[0] + p[1] < sorted[first][0] + sorted[first][1]) first = i;
  });
  return [0, 1, 2, 3].map((i) => sorted[(first + i) % 4]) as Quad;
}

/** מטריצת ההיטל (8 מקדמים) שמעבירה את המלבן ‎w×h‎ אל המרובע q. */
export function rectToQuad(w: number, h: number, q: Quad): number[] {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const sx = x0 - x1 + x2 - x3;
  const sy = y0 - y1 + y2 - y3;
  const dx1 = x1 - x2;
  const dx2 = x3 - x2;
  const dy1 = y1 - y2;
  const dy2 = y3 - y2;
  const det = dx1 * dy2 - dx2 * dy1;
  const g = (sx * dy2 - dx2 * sy) / det;
  const k = (dx1 * sy - sx * dy1) / det;
  return [
    (x1 - x0 + g * x1) / w,
    (x3 - x0 + k * x3) / h,
    x0,
    (y1 - y0 + g * y1) / w,
    (y3 - y0 + k * y3) / h,
    y0,
    g / w,
    k / h,
  ];
}

const A4 = 297 / 210;
const LETTER = 11 / 8.5;

/** אורך המוקד של מצלמת טלפון רגילה, ביחס לצלע הארוכה של הצילום. */
const FOCAL = 0.75;

/** היחס האמיתי בין רוחב הדף לגובהו, כולל תיקון על הזווית שבה צולם (צד רחוק נראה קצר יותר). */
export function pageAspect(q: Quad, photo: { width: number; height: number }) {
  const centered = q.map(([x, y]) => [x - photo.width / 2, y - photo.height / 2]) as Quad;
  const [a, b, , d, e, , g, k] = rectToQuad(1, 1, centered);
  const f = FOCAL * Math.max(photo.width, photo.height);
  return Math.hypot(a / f, d / f, g) / Math.hypot(b / f, e / f, k);
}

/** מקרב מעט את הפינות למרכז, כדי שלא יישאר פס דק מהרקע בשולי הדף. */
export function shrink(q: Quad, by: number) {
  const cx = q.reduce((sum, p) => sum + p[0], 0) / 4;
  const cy = q.reduce((sum, p) => sum + p[1], 0) / 4;
  return q.map(([x, y]) => [x + (cx - x) * by, y + (cy - y) * by]) as Quad;
}

/** מידות הדף המיושר. כשהיחס קרוב לדף תקני משתמשים ביחס המדויק שלו. */
export function outputSize(q: Quad, photo: { width: number; height: number }, maxSide: number) {
  const width = Math.max(distance(q[0], q[1]), distance(q[3], q[2]));
  const height = Math.max(distance(q[0], q[3]), distance(q[1], q[2]));
  const long = Math.max(1, Math.round(Math.min(maxSide, Math.max(width, height))));
  const aspect = pageAspect(q, photo);
  let ratio = Math.max(aspect, 1 / aspect);
  const standard = Math.abs(ratio - A4) <= Math.abs(ratio - LETTER) ? A4 : LETTER;
  if (Math.abs(ratio / standard - 1) < 0.09) ratio = standard;
  const short = Math.max(1, Math.round(long / ratio));
  return aspect <= 1 ? { width: short, height: long } : { width: long, height: short };
}
