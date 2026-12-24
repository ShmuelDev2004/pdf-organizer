import type { Pt } from '../types';
import { type Quad, area, distance, isConvex, orderCorners } from './geometry';
import type { Raster } from './image';

const ANGLES = 180;
const SPREAD = 6;
const MAX_LINES = 28;
const AREA_POWER = 0.35;
const MIN_SUPPORT = 0.45;

interface Line {
  /** כיוון הניצב לקו, ברדיאנים. */
  theta: number;
  rho: number;
}

/**
 * מאתר דף בתמונה מוקטנת (צלע ארוכה של 200–320 פיקסלים).
 * מוצאים קצוות, מהם קווים ישרים (התמרת הף), ובוחרים את ארבעת הקווים שיוצרים
 * את המרובע הגדול ביותר שיש קצה ברור לאורך כל צלעותיו. מחזיר null אם אין כזה.
 */
export function detectPage(image: Raster): Quad | null {
  const { width, height } = image;
  const edges = findEdges(image);
  const lines = findLines(edges, width, height);

  // קצה נחשב רק אם כיוונו מתאים לכיוון הצלע, כדי ששורות טקסט לא ייחשבו לצלע שחוצה אותן
  const supported = (a: Pt, b: Pt) => {
    const length = distance(a, b);
    const samples = Math.max(8, Math.round(length / 2));
    const nx = -(b[1] - a[1]) / length;
    const ny = (b[0] - a[0]) / length;
    let hits = 0;
    let inside = 0;
    for (let s = 0; s <= samples; s++) {
      const x = a[0] + ((b[0] - a[0]) * s) / samples;
      const y = a[1] + ((b[1] - a[1]) * s) / samples;
      if (x < 1 || y < 1 || x >= width - 1 || y >= height - 1) continue;
      inside++;
      for (let t = -2; t <= 2; t++) {
        const px = Math.round(x + nx * t);
        const py = Math.round(y + ny * t);
        if (px < 0 || py < 0 || px >= width || py >= height) continue;
        const i = py * width + px;
        if (edges.on[i] && Math.abs(edges.dx[i] * nx + edges.dy[i] * ny) > 0.9 * edges.mag[i]) {
          hits++;
          break;
        }
      }
    }
    return inside < samples * 0.6 ? 0 : hits / inside;
  };

  const pairs: [Line, Line][] = [];
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      if (angleGap(lines[i], lines[j]) < Math.PI / 5) pairs.push([lines[i], lines[j]]);
    }
  }

  const frame = width * height;
  const margin = 0.04 * Math.max(width, height);
  let best: Quad | null = null;
  let bestScore = 0;
  for (let i = 0; i < pairs.length; i++) {
    for (let j = i + 1; j < pairs.length; j++) {
      const [a, b] = pairs[i];
      const [c, d] = pairs[j];
      if (Math.min(angleGap(a, c), angleGap(a, d), angleGap(b, c), angleGap(b, d)) < Math.PI / 4) continue;
      const corners = [meet(a, c), meet(a, d), meet(b, c), meet(b, d)];
      if (
        corners.some(
          (p) => !p || p[0] < -margin || p[1] < -margin || p[0] > width + margin || p[1] > height + margin,
        )
      ) {
        continue;
      }
      const quad = orderCorners(corners as Pt[]);
      const size = area(quad) / frame;
      if (size < 0.12 || size > 0.985 || !isConvex(quad)) continue;
      // שורות כתב הן קצה מצוין, ולכן מעדיפים מרובע גדול יותר גם אם קציו קצת פחות ברורים
      const weight = size ** AREA_POWER;
      if (weight <= bestScore) continue; // גם עם צלעות מושלמות לא ינצח
      const sides = quad.map((p, k) => supported(p, quad[(k + 1) % 4]));
      const weakest = Math.min(...sides);
      if (weakest < MIN_SUPPORT) continue;
      const score = weight * (0.5 * weakest + 0.125 * sides.reduce((sum, v) => sum + v, 0));
      if (score > bestScore) {
        bestScore = score;
        best = quad;
      }
    }
  }
  return best?.map(([x, y]) => [
    Math.max(0, Math.min(width, x)),
    Math.max(0, Math.min(height, y)),
  ]) as Quad | null ?? null;
}

const angleGap = (a: Line, b: Line) => {
  const d = Math.abs(a.theta - b.theta);
  return Math.min(d, Math.PI - d);
};

function meet(a: Line, b: Line): Pt | null {
  const det = Math.cos(a.theta) * Math.sin(b.theta) - Math.sin(a.theta) * Math.cos(b.theta);
  if (Math.abs(det) < 1e-6) return null;
  return [
    (a.rho * Math.sin(b.theta) - b.rho * Math.sin(a.theta)) / det,
    (b.rho * Math.cos(a.theta) - a.rho * Math.cos(b.theta)) / det,
  ];
}

interface Edges {
  on: Uint8Array;
  dx: Float32Array;
  dy: Float32Array;
  mag: Float32Array;
}

function findEdges({ data, width, height }: Raster): Edges {
  const n = width * height;
  const dx = new Float32Array(n);
  const dy = new Float32Array(n);
  const mag = new Float32Array(n);
  const channel = new Float32Array(n);
  // בכל נקודה לוקחים את הערוץ עם הקצה החזק ביותר: נייר לבן על שולחן בהיר נבדל לפעמים רק בגוון
  for (let c = 0; c < 3; c++) {
    for (let i = 0; i < n; i++) channel[i] = data[i * 4 + c];
    const v = blur(blur(channel, width, height), width, height);
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const i = y * width + x;
        const gx =
          v[i - width + 1] + 2 * v[i + 1] + v[i + width + 1] - v[i - width - 1] - 2 * v[i - 1] - v[i + width - 1];
        const gy =
          v[i + width - 1] + 2 * v[i + width] + v[i + width + 1] - v[i - width - 1] - 2 * v[i - width] - v[i - width + 1];
        const m = Math.hypot(gx, gy);
        if (m > mag[i]) {
          mag[i] = m;
          dx[i] = gx;
          dy[i] = gy;
        }
      }
    }
  }

  // משאירים רק את שיא הקצה, ברוחב פיקסל
  const thin = new Float32Array(n);
  const strengths: number[] = [];
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const m = mag[i];
      if (m < 12) continue;
      const step = Math.round(dx[i] / m) + Math.round(dy[i] / m) * width;
      if (m >= mag[i + step] && m > mag[i - step]) {
        thin[i] = m;
        strengths.push(m);
      }
    }
  }
  strengths.sort((a, b) => a - b);
  const threshold = Math.max(14, (strengths[Math.floor(strengths.length * 0.9)] ?? 0) * 0.12);
  const on = new Uint8Array(n);
  for (let i = 0; i < n; i++) on[i] = thin[i] >= threshold ? 1 : 0;
  return { on, dx, dy, mag };
}

function blur(src: Float32Array, width: number, height: number) {
  const pass = (from: Float32Array, step: number, limit: number, position: (i: number) => number) => {
    const to = new Float32Array(from.length);
    for (let i = 0; i < from.length; i++) {
      const p = position(i);
      const before = p > 0 ? from[i - step] : from[i];
      const after = p < limit - 1 ? from[i + step] : from[i];
      to[i] = (before + 2 * from[i] + after) / 4;
    }
    return to;
  };
  return pass(pass(src, 1, width, (i) => i % width), width, height, (i) => (i / width) | 0);
}

/** מוצא את הקו עם הכי הרבה נקודות, מסיר אותן, וחוזר. כך אותו קו לא נספר פעמיים. */
function findLines({ on, dx, dy }: Edges, width: number, height: number): Line[] {
  const reach = Math.ceil(Math.hypot(width, height)) + 1;
  const rhos = 2 * reach + 1;
  const votes = new Int32Array(ANGLES * rhos);
  const cos = Array.from({ length: ANGLES }, (_, t) => Math.cos((t * Math.PI) / ANGLES));
  const sin = Array.from({ length: ANGLES }, (_, t) => Math.sin((t * Math.PI) / ANGLES));

  let points: { x: number; y: number; angle: number }[] = [];
  for (let i = 0; i < on.length; i++) {
    if (!on[i]) continue;
    const angle = Math.round((Math.atan2(dy[i], dx[i]) * ANGLES) / Math.PI);
    points.push({ x: i % width, y: (i / width) | 0, angle: (angle + ANGLES) % ANGLES });
  }
  // כל נקודה מצביעה רק לקווים שמתאימים לכיוון הקצה שלה
  const vote = (p: (typeof points)[number], value: number) => {
    for (let k = -SPREAD; k <= SPREAD; k++) {
      const t = (p.angle + k + ANGLES) % ANGLES;
      votes[t * rhos + Math.round(p.x * cos[t] + p.y * sin[t]) + reach] += value;
    }
  };
  for (const p of points) vote(p, 1);

  const minVotes = 0.12 * Math.min(width, height);
  const lines: Line[] = [];
  while (lines.length < MAX_LINES) {
    let at = 0;
    for (let i = 1; i < votes.length; i++) if (votes[i] > votes[at]) at = i;
    if (votes[at] < minVotes) break;
    const t = (at / rhos) | 0;
    const rho = (at % rhos) - reach;
    lines.push({ theta: (t * Math.PI) / ANGLES, rho });
    points = points.filter((p) => {
      const turn = Math.abs(p.angle - t);
      const onLine =
        Math.abs(p.x * cos[t] + p.y * sin[t] - rho) <= 3 && Math.min(turn, ANGLES - turn) <= SPREAD + 4;
      if (onLine) vote(p, -1);
      return !onLine;
    });
  }
  return lines;
}
