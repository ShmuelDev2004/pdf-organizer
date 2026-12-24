import { type Quad, outputSize, rectToQuad } from './geometry';

/** תמונת RGBA פשוטה. ‏ImageData של הדפדפן מתאים לה, ובבדיקות אפשר ליצור אותה בלי דפדפן. */
export interface Raster {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export type Filter = 'color' | 'bw' | 'photo';

/** חותך את המרובע מהתמונה ומיישר אותו למלבן. */
export function flatten(src: Raster, quad: Quad, maxSide = 2400): Raster {
  const { width, height } = outputSize(quad, src, maxSide);
  const [a, b, c, d, e, f, g, h] = rectToQuad(width, height, quad);
  const out = new Uint8ClampedArray(width * height * 4);
  const { data, width: sw, height: sh } = src;
  const maxX = sw - 1.001;
  const maxY = sh - 1.001;
  let o = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = x + 0.5;
      const v = y + 0.5;
      const w = g * u + h * v + 1;
      const px = Math.max(0, Math.min(maxX, (a * u + b * v + c) / w - 0.5));
      const py = Math.max(0, Math.min(maxY, (d * u + e * v + f) / w - 0.5));
      const ix = px | 0;
      const iy = py | 0;
      const fx = px - ix;
      const fy = py - iy;
      const i = (iy * sw + ix) * 4;
      const j = i + sw * 4;
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;
      out[o] = data[i] * w00 + data[i + 4] * w10 + data[j] * w01 + data[j + 4] * w11;
      out[o + 1] = data[i + 1] * w00 + data[i + 5] * w10 + data[j + 1] * w01 + data[j + 5] * w11;
      out[o + 2] = data[i + 2] * w00 + data[i + 6] * w10 + data[j + 2] * w01 + data[j + 6] * w11;
      out[o + 3] = 255;
      o += 4;
    }
  }
  return { data: out, width, height };
}

const GRID = 32;

/**
 * מעריך את צבע הנייר הריק בכל אזור (כולל צל וגוון של תאורה) ומחלק בו,
 * כך שהנייר נעשה לבן אחיד והכתב נשאר כהה.
 */
export function enhance(src: Raster, filter: Filter): Raster {
  if (filter === 'photo') return src;
  const { data, width, height } = src;
  const cols = Math.max(2, Math.min(GRID, Math.floor(width / 8)));
  const rows = Math.max(2, Math.min(GRID, Math.floor(height / 8)));
  const paper = [0, 1, 2].map((c) => paperLevel(src, c, cols, rows));

  const out = new Uint8ClampedArray(data.length);
  // תחום הבהירות שנמתח לשחור מלא ולבן מלא
  const [dark, light] = filter === 'bw' ? [0.42, 0.82] : [0.12, 0.9];
  const colAt = new Int32Array(width);
  const colPart = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    const gx = Math.max(0, Math.min(cols - 1.001, ((x + 0.5) * cols) / width - 0.5));
    colAt[x] = gx | 0;
    colPart[x] = gx - colAt[x];
  }
  for (let y = 0; y < height; y++) {
    const gy = Math.max(0, Math.min(rows - 1.001, ((y + 0.5) * rows) / height - 0.5));
    const r = gy | 0;
    const fy = gy - r;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const p = r * cols + colAt[x];
      const fx = colPart[x];
      const level = (c: number) => {
        const m = paper[c];
        const bg = (m[p] * (1 - fx) + m[p + 1] * fx) * (1 - fy) + (m[p + cols] * (1 - fx) + m[p + cols + 1] * fx) * fy;
        return data[i + c] / bg;
      };
      const red = level(0);
      const green = level(1);
      const blue = level(2);
      if (filter === 'bw') {
        const v = ((0.3 * red + 0.59 * green + 0.11 * blue - dark) / (light - dark)) * 255;
        out[i] = out[i + 1] = out[i + 2] = v;
      } else {
        out[i] = ((red - dark) / (light - dark)) * 255;
        out[i + 1] = ((green - dark) / (light - dark)) * 255;
        out[i + 2] = ((blue - dark) / (light - dark)) * 255;
      }
      out[i + 3] = 255;
    }
  }
  return { data: out, width, height };
}

function paperLevel({ data, width, height }: Raster, channel: number, cols: number, rows: number) {
  const levels = new Float32Array(cols * rows);
  const histogram = new Uint32Array(256);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      histogram.fill(0);
      const x0 = Math.floor((c * width) / cols);
      const x1 = Math.floor(((c + 1) * width) / cols);
      const y0 = Math.floor((r * height) / rows);
      const y1 = Math.floor(((r + 1) * height) / rows);
      const step = Math.max(1, Math.floor((x1 - x0) / 24));
      let count = 0;
      for (let y = y0; y < y1; y += step) {
        for (let x = x0; x < x1; x += step) {
          histogram[data[(y * width + x) * 4 + channel]]++;
          count++;
        }
      }
      let left = count * 0.15;
      let value = 255;
      while (value > 0 && (left -= histogram[value]) > 0) value--;
      levels[r * cols + c] = value;
    }
  }
  // אזור כהה כולו (תמונה, כותרת צבועה) אינו צל: לא נותנים לרמה לרדת הרבה מתחת לסביבה
  const sorted = [...levels].sort((a, b) => a - b);
  const floor = Math.max(16, sorted[Math.floor(sorted.length * 0.85)] * 0.45);
  const out = new Float32Array(levels.length);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const near: number[] = [];
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const rr = r + dr;
          const cc = c + dc;
          if (rr >= 0 && cc >= 0 && rr < rows && cc < cols) near.push(levels[rr * cols + cc]);
        }
      }
      near.sort((a, b) => a - b);
      out[r * cols + c] = Math.max(floor, near[near.length >> 1]);
    }
  }
  return out;
}
