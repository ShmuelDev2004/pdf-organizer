import { PDFArray, PDFDocument, PDFRawStream, decodePDFRawStream, degrees } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { buildPdf } from '../src/pdf/export';
import type { Mark, PageItem } from '../src/types';

// PNG של פיקסל אחד
const png = Uint8Array.from(
  atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='),
  (c) => c.charCodeAt(0),
);
const rasterize = async () => ({ png, width: 100, height: 20 });
const red: Mark = { kind: 'pen', color: '#ff0000', width: 2, points: [[10, 10], [50, 60]] };

/** מסמך שרוחב כל דף בו מזהה אותו: 200, 201, 202... */
async function source(count: number) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < count; i++) doc.addPage([200 + i, 300]).drawText(`page ${i}`, { x: 20, y: 20 });
  // שמירה וטעינה מחדש, כמו קובץ אמיתי
  return PDFDocument.load(await doc.save());
}

const item = (index: number, extra: Partial<PageItem> = {}, sourceId = 's'): PageItem => ({
  id: `${sourceId}${index}${Math.random()}`,
  sourceId,
  index,
  rotation: 0,
  marks: [],
  ...extra,
});

function content(doc: PDFDocument, i: number) {
  const c = doc.getPage(i).node.Contents();
  const streams = c instanceof PDFArray ? c.asArray().map((r) => doc.context.lookup(r)) : [c];
  return streams.map((s) => new TextDecoder().decode(decodePDFRawStream(s as PDFRawStream).decode())).join('\n');
}

describe('ייצוא', () => {
  it('שומר על הסדר וממזג כמה קבצים', async () => {
    const docs: Record<string, PDFDocument> = { a: await source(3), b: await source(2) };
    const bytes = await buildPdf(
      [item(2, {}, 'a'), item(1, {}, 'b'), item(0, {}, 'a')],
      (id) => docs[id],
      rasterize,
    );
    const out = await PDFDocument.load(bytes);
    expect(out.getPages().map((p) => p.getWidth())).toEqual([202, 201, 200]);
  });

  it('מוסיף את הסיבוב לסיבוב המקורי', async () => {
    const doc = await source(1);
    doc.getPage(0).setRotation(degrees(270));
    const out = await PDFDocument.load(await buildPdf([item(0, { rotation: 180 })], () => doc, rasterize));
    expect(out.getPage(0).getRotation().angle).toBe(90);
  });

  it('סימון על עותק אחד לא מופיע בעותק השני', async () => {
    const doc = await source(1);
    // תוכן כמערך ישיר: המקרה שבו שני העותקים חולקים אותו אובייקט
    doc.getPage(0).drawText('more', { x: 5, y: 5 });
    const reloaded = await PDFDocument.load(await doc.save());
    const out = await PDFDocument.load(
      await buildPdf([item(0, { marks: [red] }), item(0)], () => reloaded, rasterize),
    );
    expect(content(out, 0)).toContain('1 0 0 RG');
    expect(content(out, 1)).not.toContain('1 0 0 RG');
    expect(content(out, 1)).toContain('Tj');
  });

  it('כותב את כל סוגי הסימונים', async () => {
    const doc = await source(1);
    const marks: Mark[] = [
      red,
      { ...red, kind: 'marker', color: '#ffd400', width: 14 },
      { ...red, points: [[5, 5]] },
      { kind: 'cover', from: [100, 100], to: [40, 60] },
      { kind: 'text', text: 'שלום', color: '#000000', size: 14, center: [100, 150], angle: 90 },
    ];
    const out = await PDFDocument.load(await buildPdf([item(0, { marks })], () => doc, rasterize));
    const text = content(out, 0);
    expect(text).toMatch(/\/GS\S* gs/);
    expect(text).toMatch(/\/Image\S* Do/);
    // מרכז התמונה נשאר ב-(100,150) גם בסיבוב: הפינה היא (110,100)
    expect(text).toMatch(/1 0 0 1 110 100 cm/);
  });
});
