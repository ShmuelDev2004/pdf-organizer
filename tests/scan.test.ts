import { describe, expect, it } from 'vitest';
import { detectPage } from '../src/scan/detect';
import { type Quad, distance, isConvex, orderCorners, outputSize, rectToQuad } from '../src/scan/geometry';
import type { Pt } from '../src/types';
import { type Raster, enhance, flatten } from '../src/scan/image';

/** מספרים אקראיים קבועים, כדי שהבדיקה תיתן תמיד אותה תוצאה. */
function random(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

function inside(q: Quad, x: number, y: number) {
  return q.every(([ax, ay], i) => {
    const [bx, by] = q[(i + 1) % 4];
    return (bx - ax) * (y - ay) - (by - ay) * (x - ax) >= 0;
  });
}

/** "צילום" של דף עם שורות כתב על שולחן, עם רעש וצל הדרגתי. */
function photo(quad: Quad, paper: number[], table: number[], seed = 1, w = 240, h = 320): Raster {
  const rnd = random(seed);
  const data = new Uint8ClampedArray(w * h * 4);
  // קואורדינטות בתוך הדף, מתוך פתרון הפוך של ההיטל
  const [a, b, c, d, e, f, g, k] = rectToQuad(1, 1, quad);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const page = inside(quad, x, y);
      let shade = 1 - 0.35 * (x / w);
      if (page) {
        const m = [a - g * x, b - k * x, x - c, d - g * y, e - k * y, y - f];
        const det = m[0] * m[4] - m[1] * m[3];
        const u = (m[2] * m[4] - m[1] * m[5]) / det;
        const v = (m[0] * m[5] - m[2] * m[3]) / det;
        const row = (v * 22) % 1;
        if (u > 0.12 && u < 0.88 && v > 0.08 && v < 0.9 && row < 0.35 && (u * 60) % 1 < 0.7) shade *= 0.3;
      } else if ((y >> 4) % 2) shade *= 0.93;
      for (let ch = 0; ch < 3; ch++) data[i + ch] = (page ? paper : table)[ch] * shade + (rnd() - 0.5) * 14;
      data[i + 3] = 255;
    }
  }
  return { data, width: w, height: h };
}

const worst = (a: Quad, b: Quad) => Math.max(...a.map((p, i) => distance(p, b[i])));

describe('זיהוי דף', () => {
  const white = [240, 238, 232];
  const cases: [string, Quad, number[], number[]][] = [
    ['ישר על שולחן כהה', [[40, 40], [200, 42], [202, 280], [38, 278]], white, [70, 50, 40]],
    ['בזווית ובפרספקטיבה', [[70, 50], [190, 70], [215, 290], [25, 260]], white, [90, 80, 70]],
    ['מסובב', [[100, 25], [225, 110], [140, 295], [15, 200]], white, [60, 80, 60]],
    ['על שולחן בהיר', [[45, 35], [205, 50], [195, 285], [30, 270]], white, [196, 188, 172]],
    ['דף כהה על רקע לבן', [[50, 60], [190, 55], [195, 260], [45, 265]], [120, 130, 160], [235, 235, 235]],
  ];
  it.each(cases)('%s', (_, quad, paper, table) => {
    for (const seed of [1, 2, 3]) {
      const found = detectPage(photo(quad, paper, table, seed));
      expect(found).not.toBeNull();
      expect(worst(found!, quad)).toBeLessThan(6);
    }
  });

  it('מזהה לפחות 90% מצילומים אקראיים', () => {
    const rnd = random(99);
    let good = 0;
    let total = 0;
    for (let k = 0; k < 90; k++) {
      const cx = 120 + (rnd() - 0.5) * 30;
      const cy = 160 + (rnd() - 0.5) * 40;
      const hw = 60 + rnd() * 42;
      const hh = Math.min(150, hw * (1.15 + rnd() * 0.35));
      const turn = (rnd() - 0.5) * (rnd() < 0.3 ? 1.5 : 0.4);
      const signs: Pt[] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
      const quad = orderCorners(
        signs.map(([sx, sy]) => {
          const x = sx * hw * (1 + (rnd() - 0.5) * 0.25);
          const y = sy * hh * (1 + (rnd() - 0.5) * 0.12);
          return [cx + x * Math.cos(turn) - y * Math.sin(turn), cy + x * Math.sin(turn) + y * Math.cos(turn)];
        }),
      );
      const shade = 40 + rnd() * 150;
      if (quad.some(([x, y]) => x < 3 || y < 3 || x > 237 || y > 317)) continue;
      total++;
      const found = detectPage(photo(quad, [240, 238, 230], [shade, shade * 0.95, shade * 0.87], k));
      if (found && worst(found, quad) < 6) good++;
    }
    expect(total).toBeGreaterThan(40);
    expect(good / total).toBeGreaterThan(0.9);
  });

  it('לא ממציא דף כשאין', () => {
    const rnd = random(5);
    const data = new Uint8ClampedArray(240 * 320 * 4);
    for (let i = 0; i < data.length; i++) data[i] = 120 + rnd() * 40;
    expect(detectPage({ data, width: 240, height: 320 })).toBeNull();
  });
});

describe('יישור', () => {
  it('ההיטל מעביר את פינות המלבן לפינות הדף', () => {
    const q: Quad = [[10, 20], [180, 5], [210, 300], [30, 260]];
    const m = rectToQuad(100, 140, q);
    const at = (x: number, y: number) => {
      const w = m[6] * x + m[7] * y + 1;
      return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w];
    };
    [[0, 0], [100, 0], [100, 140], [0, 140]].forEach(([x, y], i) => {
      expect(at(x, y)[0]).toBeCloseTo(q[i][0], 6);
      expect(at(x, y)[1]).toBeCloseTo(q[i][1], 6);
    });
  });

  it('מסדר פינות ומזהה מרובע מעוות', () => {
    const q = orderCorners([[90, 95], [5, 8], [10, 100], [100, 4]]);
    expect(q).toEqual([[5, 8], [100, 4], [90, 95], [10, 100]]);
    expect(isConvex(q)).toBe(true);
    expect(isConvex([q[1], q[0], q[2], q[3]])).toBe(false);
  });

  it('דף שיחסו קרוב ל-A4 מקבל יחס מדויק', () => {
    const photo = { width: 1500, height: 2000 };
    const { width, height } = outputSize([[250, 300], [1250, 300], [1250, 1670], [250, 1670]], photo, 2400);
    expect(height / width).toBeCloseTo(297 / 210, 2);
  });

  it('משחזר את יחס הדף גם בצילום מהצד', () => {
    // מצלמה אמיתית: דף A4 מוטה במרחב ומוטל על החיישן
    const photo = { width: 1500, height: 2000 };
    for (const focal of [0.68, 0.75, 0.85]) {
      for (const tilt of [0, 0.3, 0.6]) {
        for (const turn of [-0.3, 0, 0.3]) {
          const f = focal * photo.height;
          const quad = ([[-105, -148.5], [105, -148.5], [105, 148.5], [-105, 148.5]] as Pt[]).map(([x, y]) => {
            const [u, v] = [x * Math.cos(turn) - y * Math.sin(turn), x * Math.sin(turn) + y * Math.cos(turn)];
            const z = 420 + v * Math.sin(tilt);
            return [750 + (f * u) / z, 1000 + (f * v * Math.cos(tilt)) / z];
          }) as Quad;
          const { width, height } = outputSize(quad, photo, 2400);
          expect(Math.abs(height / width / (297 / 210) - 1)).toBeLessThan(0.02);
        }
      }
    }
  });
});

describe('ניקוי', () => {
  const quad: Quad = [[40, 40], [200, 42], [202, 280], [38, 278]];
  const page = flatten(photo(quad, [240, 238, 232], [70, 50, 40]), quad);
  const pixel = (r: Raster, u: number, v: number) =>
    r.data[(Math.floor(v * r.height) * r.width + Math.floor(u * r.width)) * 4];

  it.each(['color', 'bw'] as const)('הנייר נעשה לבן משני צדי הצל (%s)', (filter) => {
    const out = enhance(page, filter);
    // שוליים ריקים, בצד המואר ובצד המוצל
    for (const u of [0.06, 0.94]) {
      let sum = 0;
      for (let k = 0; k < 40; k++) sum += pixel(out, u, 0.2 + k * 0.015);
      expect(sum / 40).toBeGreaterThan(238);
    }
    // הכתב נשאר כהה
    let darkest = 255;
    for (let i = 0; i < out.data.length; i += 4) darkest = Math.min(darkest, out.data[i]);
    expect(darkest).toBeLessThan(70);
  });

  it('"מקורי" לא משנה דבר', () => expect(enhance(page, 'photo')).toBe(page));
});
