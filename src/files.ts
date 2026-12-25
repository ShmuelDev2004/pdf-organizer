import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { UserError } from './errors';

interface OpenedFile {
  path?: string;
  name?: string;
  type?: string;
}

/** התוסף שלנו בצד האנדרואיד: PdfFilesPlugin.java */
interface PdfFilesPlugin {
  saveAs(options: { path: string; name: string }): Promise<{ saved: boolean }>;
  takeOpened(): Promise<{ files: OpenedFile[] }>;
  clearCaptures(): Promise<void>;
  addListener(event: 'opened', fn: () => void): Promise<PluginListenerHandle>;
}
const PdfFiles = registerPlugin<PdfFilesPlugin>('PdfFiles');
export const isNative = Capacitor.isNativePlatform();

const CHUNK = 768 * 1024; // מתחלק ב-3, כדי שחלקי base64 יתחברו בלי ריפוד באמצע
const OUT_DIR = 'export';

const base64 = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/** כותב לתיקייה הזמנית של האפליקציה, בחלקים, כדי שקובץ גדול לא ימלא את הזיכרון. */
async function writeTemp(bytes: Uint8Array, name: string) {
  await Filesystem.rmdir({ path: OUT_DIR, directory: Directory.Cache, recursive: true }).catch(() => {});
  const path = `${OUT_DIR}/${name}`;
  const blob = new Blob([bytes as BlobPart]);
  for (let at = 0; at < blob.size; at += CHUNK) {
    const data = await base64(blob.slice(at, at + CHUNK));
    const options = { path, directory: Directory.Cache, data };
    if (at === 0) await Filesystem.writeFile({ ...options, recursive: true });
    else await Filesystem.appendFile(options);
  }
  return (await Filesystem.getUri({ path, directory: Directory.Cache })).uri;
}

/** שם קובץ חוקי, עם סיומת אחת. */
export function fileName(input: string) {
  const clean = input
    .replace(/\.pdf$/i, '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[ .]+/, '')
    .trim()
    .slice(0, 80);
  return `${clean || 'מסמך'}.pdf`;
}

/** מחזיר false אם המשתמש ביטל. */
export async function saveFile(bytes: Uint8Array, name: string) {
  if (isNative) return (await PdfFiles.saveAs({ path: await writeTemp(bytes, name), name })).saved;
  const blob = new Blob([bytes as BlobPart], { type: 'application/pdf' });
  const claude = (window as { claude?: ClaudePage }).claude;
  if (claude?.use) return saveInClaude(claude, blob, name);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
}

/** כשהאפליקציה מוצגת כעמוד בתוך Claude, הורדה רגילה חסומה ויש ממשק ייעודי. */
interface ClaudePage {
  use(name: 'downloads'): Promise<{ save(file: { filename: string; data: Blob }): Promise<unknown> } | null>;
}

async function saveInClaude(claude: ClaudePage, data: Blob, filename: string) {
  const downloads = await claude.use('downloads');
  if (!downloads) throw new UserError('השמירה לא זמינה בתצוגה הזו. פתחו את העמוד בדפדפן ונסו שוב.');
  try {
    await downloads.save({ filename, data });
    return true;
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === 'declined') return false;
    if (code === 'rate_limited') throw new UserError('יש כבר בקשת שמירה פתוחה. המתינו רגע ונסו שוב.');
    throw new UserError('השמירה לא זמינה כאן. פתחו את העמוד בדפדפן ונסו שוב.');
  }
}

export async function shareFile(bytes: Uint8Array, name: string) {
  const uri = await writeTemp(bytes, name);
  await Share.share({ files: [uri], dialogTitle: name }).catch((e) => {
    if (!/cancel/i.test(String(e?.message ?? e))) throw e;
  });
}

/** קבצים שנפתחו מאפליקציה אחרת ("פתח באמצעות" או "שתף"). */
export async function onOpenedFiles(handle: (files: File[]) => void) {
  if (!isNative) return;
  const take = async () => {
    const { files } = await PdfFiles.takeOpened();
    const loaded = await Promise.all(
      files.map(async (f) => {
        const blob = await (await fetch(Capacitor.convertFileSrc(f.path!))).blob();
        return new File([blob], f.name ?? 'מסמך.pdf', { type: f.type ?? 'application/pdf' });
      }),
    );
    if (loaded.length) handle(loaded);
  };
  await PdfFiles.addListener('opened', take);
  await take();
}

/** מוחק את הצילומים שהמצלמה השאירה בתיקייה של האפליקציה, כדי שמסמכים לא יישארו במכשיר. */
export async function clearCaptures() {
  if (isNative) await PdfFiles.clearCaptures().catch(console.error);
}
