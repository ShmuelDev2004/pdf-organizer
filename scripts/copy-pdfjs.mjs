// מעתיק את קובצי העזר של pdf.js (גופנים, טבלאות תווים, מפענחי תמונות) כדי שהאפליקציה תעבוד בלי אינטרנט.
import { cpSync, mkdirSync, rmSync } from 'node:fs';

const from = new URL('../node_modules/pdfjs-dist/', import.meta.url);
const to = new URL('../public/pdfjs/', import.meta.url);
rmSync(to, { recursive: true, force: true });
mkdirSync(to, { recursive: true });
for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  cpSync(new URL(dir, from), new URL(dir, to), { recursive: true });
}
