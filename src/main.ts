import '@fontsource-variable/assistant';
import '@fontsource-variable/heebo';
import '@fontsource-variable/space-grotesk';
import { App } from '@capacitor/app';
import './style.css';
import { UserError } from './errors';
import { clearCaptures, fileName, isNative, onOpenedFiles, saveFile, shareFile } from './files';
import { buildPdf } from './pdf/export';
import { rasterizeText } from './pdf/marks';
import { blankPage, decodeImage, getDoc, importCanvas, importFile, releaseAll } from './pdf/sources';
import { Store, duplicate, remove, rotate, shift } from './store';
import type { PageItem } from './types';
import { busy, h, iconButton, openDialog, toast, toolButton } from './ui/dom';
import { openEditor, type Editor } from './ui/editor';
import { createGrid } from './ui/organizer';
import { openScanner, type Scanner } from './ui/scanner';

const store = new Store();
let docName = 'מסמך';
let unsaved = false;
let editor: Editor | null = null;

// --- פתיחת קבצים ---
const picker = h('input', {
  type: 'file',
  accept: 'application/pdf,image/*',
  multiple: true,
  hidden: true,
  onchange: () => {
    const files = [...(picker.files ?? [])];
    picker.value = '';
    void addFiles(files);
  },
});

async function addFiles(files: File[]) {
  if (!files.length) return;
  const first = store.pages.length === 0;
  const added: PageItem[] = [];
  const problems: string[] = [];
  await busy('פותח קבצים…', async () => {
    for (const file of files) {
      try {
        added.push(...(await importFile(file)));
      } catch (e) {
        if (!(e instanceof UserError)) console.error(e);
        problems.push(e instanceof UserError ? e.message : `לא הצלחתי לפתוח את "${file.name}".`);
      }
    }
  });
  if (added.length) {
    if (first) docName = files[0].name.replace(/\.[^.]+$/, '');
    store.commit([...store.pages, ...added]);
  }
  if (problems.length) toast(problems.join('\n'));
}

// --- סריקה ---
let scanner: Scanner | null = null;
const camera = h('input', {
  type: 'file',
  accept: 'image/*',
  capture: 'environment',
  hidden: true,
  onchange: () => {
    const file = camera.files?.[0];
    camera.value = '';
    if (file) void scan(file);
  },
});

async function scan(file: File) {
  try {
    scanner = await busy('מזהה את הדף…', async () => {
      const photo = await decodeImage(file);
      await clearCaptures();
      scanner?.close(); // "צילום מחדש": הצילום הקודם נשאר על המסך עד שיש חדש
      return openScanner(photo, {
        // הבחירה של "דף נוסף" פותחת את המצלמה מיד, כי הדפדפן מתיר זאת רק בתוך הלחיצה עצמה
        onDone: (page, another) => {
          if (another) camera.click();
          void addScan(page);
        },
        onRetake: () => camera.click(),
        onClose: () => (scanner = null),
      });
    });
  } catch (e) {
    if (!(e instanceof UserError)) console.error(e);
    toast(e instanceof UserError ? e.message : 'לא הצלחתי לעבד את הצילום. נסו לצלם שוב.');
  }
}

async function addScan(page: HTMLCanvasElement) {
  try {
    const added = await importCanvas(page);
    if (!store.pages.length) docName = `סריקה ${new Date().toLocaleDateString('he-IL').replaceAll('.', '-')}`;
    store.commit([...store.pages, ...added]);
  } catch (e) {
    console.error(e);
    toast('הוספת הדף הסרוק לא הצליחה.');
  }
}

async function addBlank() {
  const chosen = store.selectedPages;
  const after = chosen.length ? store.pages.indexOf(chosen[chosen.length - 1]) + 1 : store.pages.length;
  const page = await blankPage(store.pages[after - 1]);
  store.commit([...store.pages.slice(0, after), ...page, ...store.pages.slice(after)]);
}

// --- פעולות על הדפים שנבחרו ---
const apply = (fn: (pages: readonly PageItem[], ids: ReadonlySet<string>) => readonly PageItem[]) => () =>
  store.commit(fn(store.pages, store.selected));

async function edit() {
  const [item] = store.selectedPages;
  if (!item || editor) return;
  const number = store.pages.indexOf(item) + 1;
  try {
    editor = await openEditor(item, `דף ${number}`, (marks) =>
      store.commit(store.pages.map((p) => (p === item ? { ...p, marks } : p))),
    );
  } catch (e) {
    console.error(e);
    toast('לא הצלחתי לפתוח את הדף לעריכה.');
    return;
  }
  const { close } = editor;
  // הסגירה יכולה לבוא מכפתור "סיום" או מכפתור החזרה של הטלפון
  const watch = new MutationObserver(() => {
    if (document.querySelector('.editor')) return;
    watch.disconnect();
    editor = null;
  });
  watch.observe(document.body, { childList: true });
  editor = { close };
}

function removeSelected() {
  if (store.selected.size === store.pages.length) {
    toast('אי אפשר למחוק את כל הדפים. צריך להישאר לפחות דף אחד.');
    return;
  }
  const count = store.selected.size;
  apply(remove)();
  toast(count === 1 ? 'הדף נמחק. אפשר להחזיר אותו בכפתור הביטול.' : `${count} דפים נמחקו. אפשר להחזיר אותם בכפתור הביטול.`);
}

// --- שמירה ---
async function save(pages: readonly PageItem[], suggested: string, whole: boolean) {
  const input = h('input', { type: 'text', dir: 'auto', 'aria-label': 'שם הקובץ', enterkeyhint: 'done' });
  input.value = suggested;
  const answer = await openDialog(
    h('h2', {}, whole ? 'שמירת הקובץ' : pages.length === 1 ? 'חילוץ דף אחד' : `חילוץ ${pages.length} דפים`),
    !whole && h('p', { class: 'note' }, 'הדפים שבחרת יישמרו בקובץ חדש. הקובץ הפתוח לא ישתנה.'),
    h('label', { class: 'field' }, 'שם הקובץ', input),
    h(
      'div',
      { class: 'dialog-actions' },
      h('button', { value: '', formnovalidate: true, type: 'button', onclick: (e: Event) => (e.target as HTMLElement).closest('dialog')!.close() }, 'ביטול'),
      isNative && h('button', { value: 'share', type: 'button', onclick: (e: Event) => (e.target as HTMLElement).closest('dialog')!.close('share') }, 'שיתוף'),
      h('button', { value: 'save', class: 'primary' }, 'שמירה'),
    ),
  );
  if (!answer) return;
  const name = fileName(input.value);
  try {
    const bytes = await busy('מכין את הקובץ…', () => buildPdf(pages, getDoc, rasterizeText));
    if (answer === 'share') await shareFile(bytes, name);
    else if (await saveFile(bytes, name)) toast(`הקובץ "${name}" נשמר.`);
    else return;
    if (whole) {
      docName = name.replace(/\.pdf$/, '');
      unsaved = false;
    }
  } catch (e) {
    console.error(e);
    toast(e instanceof UserError ? e.message : 'השמירה לא הצליחה. ייתכן שאין מספיק מקום פנוי במכשיר.');
  }
}

async function closeDocument() {
  if (unsaved) {
    const answer = await openDialog(
      h('h2', {}, 'לסגור בלי לשמור?'),
      h('p', { class: 'note' }, 'השינויים שלא נשמרו יימחקו. קובץ המקור לא השתנה.'),
      h(
        'div',
        { class: 'dialog-actions' },
        h('button', { value: 'close', class: 'danger' }, 'סגירה בלי שמירה'),
        h('button', { value: '', class: 'primary', autofocus: true }, 'להמשיך לערוך'),
      ),
    );
    if (!answer) return;
  }
  store.reset();
  releaseAll();
}

// --- המסך ---
const pick = () => picker.click();
const undoButton = iconButton('undo', 'ביטול הפעולה האחרונה', () => store.undo());
const redoButton = iconButton('redo', 'ביצוע חוזר', () => store.redo());
const heading = h('h1');
const normalBar = h(
  'header',
  { class: 'bar' },
  iconButton('close', 'סגירת הקובץ', () => void closeDocument()),
  heading,
  undoButton,
  redoButton,
  h('button', { type: 'button', class: 'primary btn-metallic-base btn-sapphire', onclick: () => void save(store.pages, docName, true) }, 'שמירה'),
);
const pickedCount = h('h1');
const pickedBar = h(
  'header',
  { class: 'bar picked' },
  iconButton('close', 'ביטול הבחירה', () => store.select([])),
  pickedCount,
  iconButton('earlier', 'הזזה לכיוון ההתחלה', apply((p, ids) => shift(p, ids, -1))),
  iconButton('later', 'הזזה לכיוון הסוף', apply((p, ids) => shift(p, ids, 1))),
  iconButton('undo', 'ביטול הפעולה האחרונה', () => store.undo()),
);
const editButton = toolButton('edit', 'עריכה', () => void edit());
const deleteButton = toolButton('trash', 'מחיקה', removeSelected);
deleteButton.classList.add('tool-danger');
const pickedTools = h(
  'footer',
  { class: 'tools' },
  editButton,
  toolButton('rotate', 'סיבוב', apply(rotate)),
  toolButton('copy', 'שכפול', apply(duplicate)),
  toolButton('extract', 'חילוץ', () => void save(store.selectedPages, `${docName} - חלק`, false)),
  deleteButton,
);
const normalTools = h(
  'footer',
  { class: 'tools' },
  toolButton('add', 'הוספת קבצים', pick),
  toolButton('scan', 'סריקה', () => camera.click()),
  toolButton('blank', 'דף ריק', () => void addBlank()),
  toolButton('all', 'בחירת הכול', () => store.select(store.pages.map((p) => p.id))),
);
const tip = h('p', { class: 'tip' }, 'הקשה בוחרת דף לעריכה. לחיצה ארוכה וגרירה מזיזה אותו.');
const grid = createGrid(store);
grid.prepend(tip);
const workspace = h('div', { class: 'workspace' }, normalBar, pickedBar, grid, normalTools, pickedTools);

const welcome = h(
  'main',
  { class: 'welcome' },
  h(
    'div',
    { class: 'welcome-card metal-card' },
    h('div', { class: 'stack', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')),
    h('h1', { class: 'text-chrome' }, 'מסדר PDF'),
    h('p', {}, 'סריקה, סידור ועריכה של קובצי PDF.'),
    h('button', { type: 'button', class: 'primary big btn-metallic-base btn-sapphire', onclick: pick }, 'בחירת קבצים'),
    h('button', { type: 'button', class: 'secondary big btn-metallic-base btn-titanium', onclick: () => camera.click() }, 'סריקת מסמך'),
    h('p', { class: 'private badge-emerald' }, 'הקבצים נשארים בטלפון ולא נשלחים לשום מקום.'),
  ),
);

document.getElementById('app')!.append(picker, camera, welcome, workspace);

let lastPages = store.pages;
function refresh() {
  const count = store.pages.length;
  const picked = store.selected.size;
  if (store.pages !== lastPages) unsaved = count > 0;
  lastPages = store.pages;
  welcome.hidden = count > 0;
  workspace.hidden = count === 0;
  heading.replaceChildren(
    h('bdi', {}, docName),
    h('small', {}, count === 1 ? 'דף אחד' : `${count} דפים`),
  );
  normalBar.hidden = normalTools.hidden = picked > 0;
  pickedBar.hidden = pickedTools.hidden = picked === 0;
  pickedCount.textContent = picked === 1 ? 'נבחר דף אחד' : `נבחרו ${picked} דפים`;
  editButton.disabled = picked !== 1;
  undoButton.disabled = !store.canUndo;
  redoButton.disabled = !store.canRedo;
}
store.subscribe(refresh);
refresh();

if (isNative) {
  void App.addListener('backButton', () => {
    const dialog = document.querySelector<HTMLDialogElement>('dialog[open]');
    if (dialog) dialog.close('');
    else if (scanner) scanner.back();
    else if (editor) editor.close();
    else if (store.selected.size) store.select([]);
    else if (store.pages.length) void closeDocument();
    else void App.exitApp();
  });
  void clearCaptures(); // אם האפליקציה נסגרה באמצע סריקה
  void onOpenedFiles((files) => {
    editor?.close();
    void addFiles(files);
  });
}
