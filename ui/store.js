// What the Library tab and the Settings panel share: the saved data (storage.*), the folders (folders.*), the scanned
// PDFs, and the actions on them. Each page has its own copy; the tab loads again when Settings closes.
import { call } from "./koldron.js";
import { EMPTY, applyImport, forgetFolder, fromSaved, merge, migrate, parseBackup, planImport, searchEntries, toBackup } from "./data.js";
import { bookmark, record } from "./reading.js";
import { applyTags, cleanTags } from "./tags.js";
import { fileId, staleCovers } from "./pagecache.js";
import { textFileOf } from "./pdftext.js";
import { deleteStored, makeCovers, setCacheLimit, storedNames } from "./pdf.js";

export const store = {
  data: structuredClone(EMPTY),
  folders: [],
  /** Folder id → its scanned files, or an Error when it couldn't be read. */
  scans: new Map(),
  /** The PDFs found (and those of folders that can't be read), with their details. */
  books: [],
  /** Set while a scan runs: `{ done, total }`, total null while the folders are read. */
  scanning: null,
  /** The saved details couldn't be read: nothing is saved over them, so they may still be recovered. */
  loadFailed: false,
  /** The folders couldn't be listed: their PDFs aren't gone, only not known here. */
  foldersFailed: false,
  /** Shows an error (each page sets its own). */
  onError: (e) => console.error(e),
  /** Called when the scan's progress changes. */
  onProgress: () => {},
};

let unsaved = false;
let saving = Promise.resolve();
/** Continue reading lives in its own stored file: it changes on every page turn, the details don't. */
const READING_FILE = "reading.json";
let readingUnsaved = false;
let savingReading = Promise.resolve();

/** Saves once the current action is done (one save for many changes), in order; never on a timer, which closing the
 *  page would cut off. Continue reading isn't part of it (saveReading). */
export function save() {
  if (unsaved || store.loadFailed) return;
  unsaved = true;
  queueMicrotask(() => {
    unsaved = false;
    saving = saving.then(() => call("storage.set", { ...store.data, reading: [] })).then(publishSearch).catch((e) => {
      saveFailed = e;
      store.onError(e);
    });
  });
}
let saveFailed = null;

/** Hands the app's global search the PDFs as they are now (after every save, and when the tab loads). */
// Only when the list changed: every list sent makes the app rebuild its whole search index before the next search, and
// most saves (view, sort, favourites) don't change what search finds.
let lastPublished = null;
export function publishSearch() {
  if (store.foldersFailed) return Promise.resolve(); // the PDFs aren't gone, only not known here
  const entries = searchEntries(store.books, fileId);
  const text = JSON.stringify(entries);
  if (text === lastPublished) return Promise.resolve();
  lastPublished = text;
  return call("search.setEntries", entries).catch(() => (lastPublished = null)); // sent again with the next save
}

/** Waits until what save() was asked to keep is kept; throws when it couldn't be. */
export async function flush() {
  if (store.loadFailed) throw new Error("The saved details couldn't be read, so nothing is saved over them.");
  saveFailed = null;
  await Promise.resolve(); // after the save queued just before
  await saving;
  if (saveFailed) throw saveFailed;
}

/** Saves Continue reading, the same way. */
function saveReading() {
  if (readingUnsaved || store.loadFailed) return;
  readingUnsaved = true;
  queueMicrotask(() => {
    readingUnsaved = false;
    const bytes = new TextEncoder().encode(JSON.stringify(store.data.reading)).buffer;
    savingReading = savingReading.then(() => call("storage.putFile", READING_FILE, bytes)).catch(store.onError);
  });
}

/** Changes PDFs' details: `change(book)` gives the new values. */
export function updateMany(keys, change) {
  const wanted = new Set(keys);
  store.books = store.books.map((b) => {
    if (!wanted.has(b.key) || !store.data.books[b.key]) return b; // its folder was removed meanwhile
    const values = change(b);
    Object.assign(store.data.books[b.key], values);
    return { ...b, ...values };
  });
  save();
}

export const update = (key, values) => updateMany([key], () => values);
export const setTrashed = (keys, trashed) => updateMany(keys, () => ({ trashed }));
export const tagMany = (keys, add, remove) => updateMany(keys, (b) => ({ tags: applyTags(b.tags, add, remove) }));

/** Saves Edit details; throws on a missing name. */
export function saveDetails(key, { name, tags, short, description, added }) {
  if (!name.trim()) throw new Error("A PDF needs a name.");
  update(key, { name: name.trim(), tags: cleanTags(tags), short: short.trim(), description: description.trim(), ...(added ? { added } : {}) });
}

/** What this device remembers of the view (folded sections, card view, widths…). */
export const view = (name, fallback) => store.data.view[name] ?? fallback;
export function setView(name, value) {
  store.data.view[name] = value;
  save();
}

// --- Continue reading ---------------------------------------------------------------------------------------------

export function readingAt(key, page, filters, pages) {
  store.data.reading = record(store.data.reading, key, page, pages, filters, Date.now());
  saveReading();
}

/** Bookmarks the PDF (noting where the DM is first, so there's something to keep), or takes the bookmark away. */
export function setBookmark(key, on, page, filters) {
  if (on && !store.data.reading.some((e) => e.key === key)) readingAt(key, page, filters);
  store.data.reading = bookmark(store.data.reading, key, on);
  saveReading();
}

// --- Folders and scanning -----------------------------------------------------------------------------------------

/** The tab shows only once a folder is added. */
function showTab() {
  call("library.setVisible", store.folders.length > 0).catch(() => {});
}

export async function load() {
  store.loadFailed = false; // set again below when this read fails too
  try {
    store.data = migrate(await call("storage.get"));
    // Kept in its own file; the list in the details is only from before that (moved over on the next save).
    const saved = await call("storage.getFile", READING_FILE);
    if (saved) {
      let list = null;
      try {
        list = JSON.parse(new TextDecoder().decode(saved));
      } catch {
        // an unreadable reading list only loses Continue reading, never the details
      }
      store.data.reading = Array.isArray(list) ? list : [];
    } else if (store.data.reading.length) saveReading();
  } catch (e) {
    store.loadFailed = true;
    store.onError(e);
  }
  setCacheLimit(store.data.pageCacheMb);
  store.foldersFailed = false;
  try {
    store.folders = await call("folders.list");
    showTab(); // not on a failed read: that would hide the tab though nothing is gone
  } catch (e) {
    store.foldersFailed = true;
    store.onError(e);
  }
  // Only Scan folders reads the folders: here the PDFs show as the last scan left them.
  store.books = fromSaved(store.data, store.folders);
}

/** Reads every folder's files; a folder that can't be read keeps showing its PDFs as last seen. Also before an import:
 *  every PDF on disk is then in the catalog, and the backup is matched against them. */
export async function readFolders() {
  const before = JSON.stringify(store.data.books);
  await Promise.all(
    store.folders.map((f) =>
      call("folders.scan", f.id, ["pdf"]).then(
        (files) => store.scans.set(f.id, files.filter((x) => /\.pdf$/i.test(x.path))),
        (e) => store.scans.set(f.id, e instanceof Error ? e : new Error(String(e))),
      ),
    ),
  );
  for (const id of store.scans.keys()) if (!store.folders.some((f) => f.id === id)) store.scans.delete(id);
  store.books = merge(
    store.data,
    store.folders.map((f) => [f.id, store.scans.get(f.id)]),
    Date.now(),
  );
  if (JSON.stringify(store.data.books) !== before) save();
}

/** Scan folders: finds new, moved and removed PDFs, then makes the missing covers, with progress. */
export async function scan() {
  if (store.scanning) return;
  store.scanning = { done: 0, total: null };
  store.onProgress();
  try {
    await readFolders();
    store.onProgress();
    // Before the covers, which can take minutes: it may save, and another panel may have saved by then.
    await dropStaleText().catch((e) => console.error("Couldn't clean up kept texts:", e));
    await makeCovers(store.books, (done, total) => {
      store.scanning = { done, total };
      store.onProgress();
    });
    // Covers of PDFs no longer here go (not when the folders couldn't be listed).
    const ids = new Set(store.books.map(fileId));
    if (!store.foldersFailed) await deleteStored(staleCovers([...(await storedNames())].map((name) => ({ name })), ids)).catch(() => {});
  } finally {
    store.scanning = null;
    store.onProgress();
  }
}

/** The PDF's MD5 as last computed; null when it changed since, or never was. */
function knownMd5(book) {
  const hash = store.data.books[book.key]?.hash;
  return hash?.size === book.size && hash.modified === book.modified ? hash.md5 : null;
}

/** The PDF's MD5, remembered while its size and modified time don't change. */
export async function md5Of(book) {
  const known = knownMd5(book);
  if (known) return known;
  const md5 = await call("folders.hash", book.folder, book.path);
  update(book.key, { hash: { md5, size: book.size, modified: book.modified } });
  return md5;
}

/** Whether a kept text's PDF is still here, maybe moved: a PDF of its size is hashed to know. One that can't be read
 *  now may be it. */
async function stillHere({ md5, size }) {
  for (const book of store.books.filter((b) => b.size === size)) {
    const known = knownMd5(book);
    if (known === md5 || (!known && book.offline)) return true;
    if (!known && (await md5Of(book).catch(() => md5)) === md5) return true;
  }
  return false;
}

/** Removes the kept texts of PDFs that are gone or changed. */
async function dropStaleText() {
  if (store.loadFailed || store.foldersFailed) return; // not every PDF is known: AI-read text costs requests to make again
  for (const { name } of await call("storage.listFiles")) {
    const text = textFileOf(name);
    if (text && !(await stillHere(text))) await call("storage.deleteFile", name);
  }
}

/** Asks for a folder, adds it and scans; the folder, or null when cancelled. */
export async function addFolder() {
  const added = await call("folders.add");
  if (!added) return null;
  if (!store.folders.some((f) => f.id === added.id)) store.folders.push(added);
  showTab();
  await scan();
  return added;
}

/** Forgets the folder and its PDFs' details; the files stay. */
export async function removeFolder(id) {
  await call("folders.remove", id);
  store.folders = store.folders.filter((f) => f.id !== id);
  store.scans.delete(id);
  forgetFolder(store.data, id);
  save();
  saveReading();
  showTab();
  store.books = store.books.filter((b) => b.folder !== id); // the other folders aren't read again
}

// --- Backups ------------------------------------------------------------------------------------------------------

/** A number with its unit ("12.5 MB"), in the system's language. */
export const unit = (n, u) => new Intl.NumberFormat(undefined, { style: "unit", unit: u, maximumFractionDigits: 1 }).format(n);

export const plural = (n, one, many = `${one}s`) => `${new Intl.NumberFormat().format(n)} ${n === 1 ? one : many}`;

/** Saves a backup where the user picks; false when cancelled. */
export function exportBackup() {
  const bytes = new TextEncoder().encode(toBackup(store.books, store.folders, Date.now())).buffer;
  return call("files.saveFile", "pdf-library-backup.json", bytes);
}

/** Reads a backup the user picks; null when cancelled. Throws on a file that isn't one. */
export async function readBackup() {
  const bytes = await call("files.pickFile", ["json"]);
  return bytes ? parseBackup(new TextDecoder().decode(bytes)) : null;
}

/** What importing `backup` would do: matched against the files the last read of the folders found on disk (an
 *  unreadable folder's PDFs as last seen). */
export const planBackup = (backup) => planImport(backup, store.books, store.folders, store.scans, Date.now());

/** Gives the PDFs the backup matches its details, keeping the current data as library-before-import.json first. An
 *  import that matches nothing changes nothing. */
export async function importBackup(backup) {
  const plan = planBackup(backup);
  if (plan.matched === 0) throw new Error("None of the backup's PDFs is in an added folder, so nothing was imported.");
  await call("storage.putFile", "library-before-import.json", new TextEncoder().encode(JSON.stringify(store.data)).buffer);
  applyImport(store.data, plan);
  store.books = store.books.map((b) => ({ ...b, ...store.data.books[b.key] }));
  save();
  return plan;
}

// --- Building the pages ------------------------------------------------------------------------------------------

/** Runs an action with the page's controls (`selector`) off; `showError` hears null first, then what it throws. */
export async function withControlsOff(action, showError, selector) {
  const controls = [...document.querySelectorAll(selector)];
  controls.forEach((c) => (c.disabled = true));
  showError(null);
  try {
    await action();
  } catch (e) {
    showError(e);
  } finally {
    controls.forEach((c) => (c.disabled = false));
  }
}

export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  for (const child of children) if (child != null && child !== false) node.append(child);
  return node;
}

export function icon(path, filled = false) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("i");
  if (filled) svg.classList.add("filled");
  const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
  p.setAttribute("d", path);
  svg.append(p);
  return svg;
}

/** Tabler Icons (MIT) outlines. */
export const ICONS = {
  x: "M18 6l-12 12M6 6l12 12",
  pencil: "M4 20h4l10.5 -10.5a2.828 2.828 0 1 0 -4 -4l-10.5 10.5v4M13.5 6.5l4 4",
  chevronDown: "M6 9l6 6l6 -6",
  home: "M5 12h-2l9 -9l9 9h-2M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-7M9 21v-6a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2v6",
  folder: "M5 4h4l3 3h7a2 2 0 0 1 2 2v8a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-11a2 2 0 0 1 2 -2",
  star: "M12 17.75l-6.172 3.245l1.179 -6.873l-5 -4.867l6.9 -1l3.086 -6.253l3.086 6.253l6.9 1l-5 4.867l1.179 6.873z",
  info: "M3 12a9 9 0 1 0 18 0a9 9 0 0 0 -18 0M12 9h.01M11 12h1v4h1",
  trash: "M4 7h16M10 11v6M14 11v6M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2 -2l1 -12M9 7v-3a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v3",
  grid: "M5 4h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1v-4a1 1 0 0 1 1 -1zM15 4h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1v-4a1 1 0 0 1 1 -1zM5 14h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1v-4a1 1 0 0 1 1 -1zM15 14h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1v-4a1 1 0 0 1 1 -1z",
  rows: "M6 4h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2v-12a2 2 0 0 1 2 -2zM4 12h16",
  bookmark: "M18 7v14l-6 -4l-6 4v-14a4 4 0 0 1 4 -4h4a4 4 0 0 1 4 4z",
  save: "M6 4h10l4 4v10a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2v-12a2 2 0 0 1 2 -2M12 14m-2 0a2 2 0 1 0 4 0a2 2 0 1 0 -4 0M14 4v4h-6v-4",
};

export const isMac = /Mac/.test(navigator.platform || navigator.userAgent);
/** Cmd on macOS, Ctrl elsewhere. */
export const modifier = (e) => (isMac ? e.metaKey : e.ctrlKey);
export const modifierName = isMac ? "Cmd" : "Ctrl";
export const typing = (e) => e.target instanceof HTMLElement && (e.target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName));
