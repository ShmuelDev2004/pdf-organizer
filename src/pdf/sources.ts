import { EncryptedPDFError, PDFDocument, ParseSpeeds } from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { newId } from '../store';
import type { PageItem } from '../types';
import { drawMarks } from './marks';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
const asset = (dir: string) => new URL(`pdfjs/${dir}/`, document.baseURI).href;

interface Source {
  /** לעריכה ולייצוא. */
  doc: PDFDocument;
  /** לתצוגה על המסך. */
  view: pdfjs.PDFDocumentProxy;
}

const sources = new Map<string, Source>();
export const getDoc = (id: string) => sources.get(id)!.doc;

/** שגיאה שההודעה שלה מיועדת למשתמש. */
export class UserError extends Error {}

const A4 = { width: 595.28, height: 841.89 };
const IMAGE_MAX_SIDE = 3000;

export async function importFile(file: File): Promise<PageItem[]> {
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  if (isPdf) return addSource(new Uint8Array(await file.arrayBuffer()), file.name);
  if (file.type.startsWith('image/')) return addSource(await imageToPdf(file), file.name);
  throw new UserError(`אי אפשר לפתוח את "${file.name}". אפשר לבחור קובצי PDF ותמונות.`);
}

async function addSource(bytes: Uint8Array, name: string): Promise<PageItem[]> {
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(bytes, { updateMetadata: false, parseSpeed: ParseSpeeds.Fast });
  } catch (e) {
    if (e instanceof EncryptedPDFError || /encrypted/i.test(String(e))) {
      throw new UserError(`הקובץ "${name}" מוגן בסיסמה או נעול לעריכה, ולכן אי אפשר לערוך אותו.`);
    }
    throw new UserError(`הקובץ "${name}" פגום או שאינו קובץ PDF תקין.`);
  }
  let view: pdfjs.PDFDocumentProxy;
  try {
    view = await pdfjs.getDocument({
      data: bytes,
      cMapUrl: asset('cmaps'),
      standardFontDataUrl: asset('standard_fonts'),
      wasmUrl: asset('wasm'),
      iccUrl: asset('iccs'),
    }).promise;
  } catch {
    throw new UserError(`הקובץ "${name}" פגום ואי אפשר להציג אותו.`);
  }
  const id = newId('s');
  sources.set(id, { doc, view });
  const count = Math.min(view.numPages, doc.getPageCount());
  return Array.from({ length: count }, (_, index) => ({
    id: newId('p'),
    sourceId: id,
    index,
    rotation: 0,
    marks: [],
  }));
}

/**
 * מפענח תמונה לקנבס, עד 3000 פיקסלים בצלע הארוכה.
 * חייבים לעבור בקנבס, כי תמונות ממצלמת הטלפון שומרות את הסיבוב בנפרד ו-PDF מתעלם ממנו.
 */
export async function decodeImage(file: File) {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new UserError(`אי אפשר לקרוא את התמונה "${file.name}".`);
  }
  const shrink = Math.min(1, IMAGE_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * shrink));
  canvas.height = Math.max(1, Math.round(bitmap.height * shrink));
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas;
}

const imageToPdf = async (file: File) => canvasToPdf(await decodeImage(file));

async function canvasToPdf(canvas: HTMLCanvasElement) {
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.88));
  if (!blob) throw new UserError('אין מספיק זיכרון פנוי לתמונה הזו.');
  const pdf = await PDFDocument.create();
  const image = await pdf.embedJpg(await blob.arrayBuffer());
  const { width, height } = image.scale(A4.height / Math.max(image.width, image.height));
  pdf.addPage([width, height]).drawImage(image, { x: 0, y: 0, width, height });
  return pdf.save();
}

export const importCanvas = async (canvas: HTMLCanvasElement) => addSource(await canvasToPdf(canvas), 'סריקה');

/** דף ריק במידות של דף קיים, או A4. */
export async function blankPage(like?: PageItem) {
  let size = A4;
  if (like) {
    const { width, height } = await viewportOf(like, 1);
    size = { width, height };
  }
  const pdf = await PDFDocument.create();
  pdf.addPage([size.width, size.height]);
  return addSource(await pdf.save(), '');
}

export async function viewportOf(item: PageItem, scale: number) {
  const page = await sources.get(item.sourceId)!.view.getPage(item.index + 1);
  return page.getViewport({ scale, rotation: (page.rotate + item.rotation) % 360 });
}

/** מצייר דף ברוחב נתון בפיקסלים. */
export async function renderPage(item: PageItem, width: number, withMarks = true) {
  const page = await sources.get(item.sourceId)!.view.getPage(item.index + 1);
  const rotation = (page.rotate + item.rotation) % 360;
  const base = page.getViewport({ scale: 1, rotation });
  const viewport = page.getViewport({ scale: width / base.width, rotation });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  await page.render({ canvas, viewport }).promise;
  if (withMarks && item.marks.length) {
    await document.fonts.ready;
    drawMarks(canvas.getContext('2d')!, item.marks, viewport);
  }
  return canvas;
}

export function releaseAll() {
  for (const s of sources.values()) void s.view.loadingTask.destroy();
  sources.clear();
}
