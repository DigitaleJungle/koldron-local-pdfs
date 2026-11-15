// What the Library tab and the Settings panel share: the saved details (storage.*), the folders (folders.*), the
// scanned PDFs, and the actions on them. Each page has its own copy; the tab loads again when Settings closes.
import { call } from "./koldron.js";
import { EMPTY, forgetFolder, fromBackup, merge, toBackup } from "./data.js";

export const store = {
  data: structuredClone(EMPTY),
  folders: [],
  /** Folder id → its scanned files, or an Error when it couldn't be read. */
  scans: new Map(),
  /** The PDFs found, with their details. */
  books: [],
  /** The saved details couldn't be read: nothing is saved over them, so they may still be recovered. */
  loadFailed: false,
  /** Shows an error (each page sets its own). */
  onError: (e) => console.error(e),
};

let unsaved = false;
let saving = Promise.resolve();

/** Saves the details once the current action is done (one save for many changes), in order; never on a timer, which
 *  closing the page would cut off. */
export function save() {
  if (unsaved || store.loadFailed) return;
  unsaved = true;
  queueMicrotask(() => {
    unsaved = false;
    saving = saving.then(() => call("storage.set", store.data)).catch(store.onError);
  });
}

/** Changes a PDF's details. */
export function update(key, change) {
  if (!store.data.books[key]) return; // its folder was removed meanwhile
  Object.assign(store.data.books[key], change);
  store.books = store.books.map((b) => (b.key === key ? { ...b, ...change } : b));
  save();
}

export async function load() {
  try {
    const saved = await call("storage.get");
    if (saved?.version === 1 && saved.books) store.data = saved;
    else if (saved !== null) throw new Error("The saved details can't be read.");
  } catch (e) {
    store.loadFailed = true;
    store.onError(e);
  }
  try {
    store.folders = await call("folders.list");
  } catch (e) {
    store.onError(e);
  }
  await scan();
}

/** Scans every folder; a folder that can't be read keeps its PDFs' details but shows none. */
export async function scan() {
  await Promise.all(
    store.folders.map((f) =>
      call("folders.scan", f.id, ["pdf"]).then(
        (files) => store.scans.set(f.id, files),
        (e) => store.scans.set(f.id, e),
      ),
    ),
  );
  const readable = [...store.scans].filter(([id, files]) => Array.isArray(files) && store.folders.some((f) => f.id === id));
  const known = Object.keys(store.data.books).length;
  store.books = merge(store.data, readable, Date.now());
  if (Object.keys(store.data.books).length !== known) save();
}

/** Asks for a folder and scans; false when cancelled. */
export async function addFolder() {
  const added = await call("folders.add");
  if (!added) return false;
  if (!store.folders.some((f) => f.id === added.id)) store.folders.push(added);
  await scan();
  return true;
}

/** Forgets the folder and its PDFs' details; the files stay. */
export async function removeFolder(id) {
  await call("folders.remove", id);
  store.folders = store.folders.filter((f) => f.id !== id);
  store.scans.delete(id);
  forgetFolder(store.data, id);
  save();
  await scan();
}

export const plural = (n, one, many = `${one}s`) => `${new Intl.NumberFormat().format(n)} ${n === 1 ? one : many}`;

/** Saves a backup where the user picks; false when cancelled. */
export function exportBackup() {
  return call("files.saveFile", "local-pdfs-backup.json", toBackup(store.books, store.folders, Date.now()));
}

/** Reads a backup the user picks, matched to the PDFs here; null when cancelled. Throws on a file that isn't one. */
export async function readBackup() {
  const bytes = await call("files.pickFile", ["json"]);
  return bytes ? fromBackup(new TextDecoder().decode(bytes), store.books, store.folders) : null;
}

export function applyBackup(matches) {
  for (const [key, details] of matches) update(key, details);
}

// --- Building the pages ------------------------------------------------------------------------------------------

export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  for (const child of children) if (child != null) node.append(child);
  return node;
}

export function icon(path, filled = false) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  if (filled) svg.style.fill = "currentColor";
  const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
  p.setAttribute("d", path);
  svg.append(p);
  return svg;
}
