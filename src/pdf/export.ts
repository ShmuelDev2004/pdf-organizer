import {
  BlendMode,
  LineCapStyle,
  LineJoinStyle,
  PDFArray,
  PDFDocument,
  PDFName,
  type PDFPage,
  degrees,
  lineTo,
  moveTo,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  setGraphicsState,
  setLineCap,
  setLineJoin,
  setLineWidth,
  setStrokingColor,
  stroke,
} from 'pdf-lib';
import type { Mark, PageItem, Stroke, TextMark } from '../types';

export const MARKER_OPACITY = 0.4;

/** הופך טקסט לתמונת PNG. נעשה בקנבס כדי שעברית, ניקוד וטקסט מעורב ייראו בדיוק כמו על המסך. */
export type TextRasterizer = (mark: TextMark) => Promise<{ png: Uint8Array; width: number; height: number }>;

export function hexToRgb(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

/** בונה קובץ PDF חדש מרשימת הדפים, לפי הסדר, עם הסיבובים והסימונים. */
export async function buildPdf(
  pages: readonly PageItem[],
  getDoc: (sourceId: string) => PDFDocument,
  rasterize: TextRasterizer,
): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  out.setProducer('pdf-organizer');
  out.setCreator('pdf-organizer');

  // מעתיקים את כל הדפים מאותו מקור יחד, כדי שגופנים ותמונות משותפים יישמרו פעם אחת בלבד.
  const bySource = new Map<string, PageItem[]>();
  for (const p of pages) {
    const list = bySource.get(p.sourceId);
    if (list) list.push(p);
    else bySource.set(p.sourceId, [p]);
  }
  const copied = new Map<string, PDFPage>();
  for (const [sourceId, items] of bySource) {
    const result = await out.copyPages(getDoc(sourceId), items.map((i) => i.index));
    items.forEach((item, i) => copied.set(item.id, result[i]));
  }

  for (const item of pages) {
    const page = out.addPage(copied.get(item.id)!);
    if (item.rotation) {
      page.setRotation(degrees((((page.getRotation().angle + item.rotation) % 360) + 360) % 360));
    }
    if (item.marks.length) {
      detachContents(page);
      for (const mark of item.marks) await drawMark(out, page, mark, rasterize);
    }
  }
  return out.save();
}

/** שני עותקים של אותו דף חולקים את רשימת התוכן; מפרידים אותה כדי שסימון על אחד לא יופיע בשני. */
function detachContents(page: PDFPage) {
  const contents = page.node.Contents();
  if (contents instanceof PDFArray) {
    page.node.set(PDFName.of('Contents'), page.doc.context.obj(contents.asArray().slice()));
  }
}

async function drawMark(doc: PDFDocument, page: PDFPage, mark: Mark, rasterize: TextRasterizer) {
  switch (mark.kind) {
    case 'cover': {
      const [x1, y1] = mark.from;
      const [x2, y2] = mark.to;
      page.drawRectangle({
        x: Math.min(x1, x2),
        y: Math.min(y1, y2),
        width: Math.abs(x2 - x1),
        height: Math.abs(y2 - y1),
        color: rgb(1, 1, 1),
      });
      return;
    }
    case 'pen':
    case 'marker':
      drawStroke(doc, page, mark);
      return;
    case 'text': {
      const { png, width, height } = await rasterize(mark);
      const image = await doc.embedPng(png);
      const a = (mark.angle * Math.PI) / 180;
      const [cx, cy] = mark.center;
      page.drawImage(image, {
        x: cx - (width / 2) * Math.cos(a) + (height / 2) * Math.sin(a),
        y: cy - (width / 2) * Math.sin(a) - (height / 2) * Math.cos(a),
        width,
        height,
        rotate: degrees(mark.angle),
      });
    }
  }
}

function drawStroke(doc: PDFDocument, page: PDFPage, mark: Stroke) {
  const [first, ...rest] = mark.points;
  if (!first) return;
  const ops = [pushGraphicsState()];
  if (mark.kind === 'marker') {
    const gs = doc.context.obj({ Type: 'ExtGState', CA: MARKER_OPACITY, BM: BlendMode.Multiply });
    ops.push(setGraphicsState(page.node.newExtGState('GS', gs)));
  }
  ops.push(
    setStrokingColor(hexToRgb(mark.color)),
    setLineWidth(mark.width),
    setLineCap(LineCapStyle.Round),
    setLineJoin(LineJoinStyle.Round),
    moveTo(...first),
    // נקודה בודדת: קו באורך אפס עם קצה עגול מצויר כעיגול.
    ...(rest.length ? rest : [first]).map((p) => lineTo(...p)),
    stroke(),
    popGraphicsState(),
  );
  page.pushOperators(...ops);
}
