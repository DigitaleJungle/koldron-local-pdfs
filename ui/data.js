// The library's data, kept with storage.set: per PDF (keyed "<folder id>/<path in it>") its name, tags, descriptions,
// favourite, trash, first-seen time and its last known size and modified time; Continue reading; and what this device
// remembers of the view. Files are found by folders.scan; their details stay while the file is gone, so a file that
// comes back keeps them. Pure functions, tested in data.test.js.
import { cleanTags } from "./tags.js";

export const VERSION = 2;
export const EMPTY = { version: VERSION, books: {}, reading: [], view: {}, pageCacheMb: null };

/** Saved data as this version keeps it; version 1 (details only) is moved forward. Throws on what it can't read. */
export function migrate(saved) {
  if (saved === null || saved === undefined) return structuredClone(EMPTY);
  if (typeof saved !== "object" || typeof saved.books !== "object" || saved.books === null || ![1, VERSION].includes(saved.version)) {
    throw new Error("The saved details can't be read.");
  }
  return {
    ...structuredClone(EMPTY),
    ...saved,
    version: VERSION,
    reading: Array.isArray(saved.reading) ? saved.reading : [],
    view: saved.view && typeof saved.view === "object" ? saved.view : {},
  };
}

export const keyOf = (folder, path) => `${folder}/${path}`;

/** The PDFs not in the trash as global search entries (search.setEntries): found by name, tags, short description and
 *  description; opening one opens it in the reader. `idOf(book)` is a short id that stays unique. Cut to the app's limits. */
export function searchEntries(books, idOf) {
  return books
    .filter((b) => !b.trashed)
    .map((b) => ({
      id: idOf(b),
      name: (b.name || stem(b.path)).slice(0, 500),
      tags: b.tags.slice(0, 50).map((t) => t.slice(0, 100)),
      summary: b.short.slice(0, 2000),
      text: b.description.slice(0, 20000),
      state: JSON.stringify({ pdf: b.key }).slice(0, 2000),
    }));
}

/** The file name without its folders and ".pdf". */
export function stem(path) {
  return path.split("/").pop().replace(/\.pdf$/i, "");
}

const fresh = (path, now) => ({ name: stem(path), added: now, tags: [], short: "", description: "", starred: false, trashed: false });

/** Whether a PDF was there at the last scan: seen (it has a size) and not since gone. */
const wasThere = (book) => book.size !== undefined && !book.missing;

/** The saved PDFs of a folder that were there at the last scan, as shown PDFs. */
function lastSeen(data, folder, offline) {
  const prefix = `${folder}/`;
  return Object.entries(data.books)
    .filter(([key, book]) => key.startsWith(prefix) && wasThere(book))
    .map(([key, book]) => ({ key, folder, path: key.slice(prefix.length), offline, ...book }));
}

/**
 * A scan's result: adds details for files seen for the first time, notes each file's size and modified time, and
 * marks the PDFs no longer there as `missing` (their details are kept, so a file that comes back keeps them).
 * `scans`: `[[folder id, files or an Error]]`. A folder that can't be read (an unplugged drive) keeps showing the PDFs
 * last seen in it, marked `offline`. Returns the shown PDFs, `{ key, folder, path, size, modified, offline, ...details }`.
 */
export function merge(data, scans, now) {
  const shown = [];
  for (const [folder, files] of scans) {
    if (!Array.isArray(files)) {
      shown.push(...lastSeen(data, folder, true));
      continue;
    }
    const found = new Set();
    for (const file of files) {
      const key = keyOf(folder, file.path);
      found.add(key);
      const book = (data.books[key] ??= fresh(file.path, now));
      book.size = file.size;
      book.modified = file.modified ?? 0;
      delete book.missing;
      shown.push({ key, folder, path: file.path, offline: false, ...book });
    }
    for (const [key, book] of Object.entries(data.books)) {
      if (key.startsWith(`${folder}/`) && !found.has(key) && book.size !== undefined) book.missing = true;
    }
  }
  return shown;
}

/** The PDFs as the last scan left them, without reading the folders (only Scan folders reads them). */
export function fromSaved(data, folders) {
  return folders.flatMap((f) => lastSeen(data, f.id, false));
}

/** Forgets a folder's PDFs. */
export function forgetFolder(data, folder) {
  for (const key of Object.keys(data.books)) if (key.startsWith(`${folder}/`)) delete data.books[key];
  data.reading = data.reading.filter((e) => !e.key.startsWith(`${folder}/`));
}

// --- Backup, in pdf-tag-simple's format (as Masters Companion's) --------------------------------------------------
// The addon never knows where a folder is, so its folders are written by name and paths as "<folder name>/<path in
// it>". On import, each backup folder is matched to an added folder by its name and by the paths of its PDFs, so a
// pdf-tag-simple or Masters Companion backup's absolute paths match too.

const withPdf = (name) => (/\.pdf$/i.test(name) ? name : `${name}.pdf`);
const withoutPdf = (name) => {
  const trimmed = name.trim();
  return trimmed.length > 4 && /\.pdf$/i.test(trimmed) ? trimmed.slice(0, -4) : trimmed;
};

/** The backup file's text. Names get ".pdf"; times in seconds. */
export function toBackup(books, folders, nowMs) {
  const names = new Map(folders.map((f) => [f.id, f.name]));
  return JSON.stringify(
    {
      version: 1,
      exported_at: Math.floor(nowMs / 1000),
      folders: folders.map((f) => f.name),
      books: books.map((b) => ({
        path: `${names.get(b.folder) ?? b.folder}/${b.path}`,
        file_name: withPdf(b.name),
        thumbnail_path: "",
        tags: b.tags,
        date_added: Math.floor(b.added / 1000),
        hidden: b.trashed,
        starred: b.starred,
        description: b.description,
        short_description: b.short,
      })),
    },
    null,
    2,
  );
}

const slashes = (path) => path.replace(/\\/g, "/").replace(/\/+$/, "");
export const baseName = (path) => slashes(path).split("/").pop();

/** A backup's folders and entries (a PDF listed twice keeps its first entry). Throws on a file that isn't one. */
export function parseBackup(text) {
  let backup;
  try {
    backup = JSON.parse(text);
  } catch {
    throw new Error("This file isn't a Local PDF's or pdf-tag-simple backup.");
  }
  const valid =
    backup &&
    Array.isArray(backup.books) &&
    (backup.folders === undefined || (Array.isArray(backup.folders) && backup.folders.every((f) => typeof f === "string"))) &&
    backup.books.every((b) => b && typeof b.path === "string");
  if (!valid) throw new Error("This file isn't a Local PDF's or pdf-tag-simple backup.");
  const seen = new Set();
  const books = backup.books.filter((b) => b.path.trim() && !seen.has(b.path) && seen.add(b.path));
  return { folders: (backup.folders ?? []).filter((f) => f.trim()), books };
}

/** The backup entry's path inside its backup folder (the longest that holds it): `[folder, path]`, or null. */
function inBackupFolder(path, backupFolders) {
  const p = slashes(path);
  let best = null;
  for (const folder of backupFolders) {
    const f = slashes(folder);
    if (p.toLowerCase().startsWith(`${f.toLowerCase()}/`) && (!best || f.length > slashes(best[0]).length)) best = [folder, p.slice(f.length + 1)];
  }
  return best;
}

/**
 * Each backup folder matched to an added folder, or null: the folder holding the most of its PDFs' paths, else one
 * with its name (ignoring case). `scans`: folder id → files (or an Error).
 */
export function matchFolders(backup, folders, scans) {
  const result = new Map();
  for (const folder of backup.folders) {
    const paths = backup.books.map((b) => inBackupFolder(b.path, backup.folders)).filter((m) => m && m[0] === folder).map((m) => m[1].toLowerCase());
    let best = null;
    let bestScore = 0;
    for (const f of folders) {
      const files = scans.get(f.id);
      const have = new Set(Array.isArray(files) ? files.map((x) => x.path.toLowerCase()) : []);
      const named = f.name.toLowerCase() === baseName(folder).toLowerCase();
      const score = paths.filter((p) => have.has(p)).length * 2 + (named ? 1 : 0);
      if (score > bestScore) [best, bestScore] = [f.id, score];
    }
    result.set(folder, best);
  }
  return result;
}

/**
 * What importing a backup does: `details` for each PDF found on disk that a backup entry matches (`books`: the PDFs a
 * scan just found), `matched`, `unmatched` (entries whose file isn't in an added folder), and `missing` (backup folders
 * with PDFs that match no added folder). PDFs the backup doesn't mention keep their details.
 */
export function planImport(backup, books, folders, scans, now) {
  const folderOf = matchFolders(backup, folders, scans);
  const byKey = new Map(books.map((b) => [b.key.toLowerCase(), b]));
  const names = new Map(folders.map((f) => [f.id, f.name]));
  const byTail = new Map(books.map((b) => [`${names.get(b.folder) ?? b.folder}/${b.path}`.toLowerCase(), b]));
  const details = new Map();
  const missing = new Set();
  let unmatched = 0;
  for (const entry of backup.books) {
    let found;
    const inside = inBackupFolder(entry.path, backup.folders);
    if (inside && folderOf.get(inside[0])) found = byKey.get(keyOf(folderOf.get(inside[0]), inside[1]).toLowerCase());
    if (!found) {
      // A path under no backup folder (or one not added): the longest "<folder name>/<path>" tail that's a PDF here.
      const parts = slashes(entry.path).toLowerCase().split("/");
      for (let i = 0; i < parts.length - 1 && !found; i++) found = byTail.get(parts.slice(i).join("/"));
    }
    if (!found || details.has(found.key)) {
      unmatched++;
      if (inside && !folderOf.get(inside[0])) missing.add(inside[0]);
      continue;
    }
    const name = withoutPdf(String(entry.file_name ?? ""));
    details.set(found.key, {
      name: name || stem(found.path),
      added: Math.max(0, Math.floor(Number(entry.date_added) || 0)) * 1000,
      tags: Array.isArray(entry.tags) ? cleanTags(entry.tags) : [],
      short: String(entry.short_description ?? ""),
      description: String(entry.description ?? ""),
      starred: entry.starred === true,
      trashed: entry.hidden === true,
    });
  }
  return { details, matched: details.size, unmatched, missing: [...missing], folders: backup.folders.length };
}

/** Puts an import's details in place: the matched PDFs get the backup's details (keeping their size and modified
 *  time); every other PDF is left as it was. */
export function applyImport(data, plan) {
  for (const [key, details] of plan.details) data.books[key] = { ...data.books[key], ...details };
}

// --- Reading ------------------------------------------------------------------------------------------------------

/** The most one folders.read call returns (the app's limit). */
export const MAX_READ = 16 * 1024 * 1024;

/** Bytes `begin` to `end` of a file as one Uint8Array, read in pieces of at most MAX_READ with `read(start, length)`
 * (which resolves to an ArrayBuffer). pdf.js joins neighbouring chunks into requests larger than one read. */
export async function readRange(read, begin, end) {
  const reads = [];
  for (let start = begin; start < end; start += MAX_READ) reads.push(read(start, Math.min(MAX_READ, end - start)));
  const pieces = await Promise.all(reads);
  const joined = new Uint8Array(pieces.reduce((n, p) => n + p.byteLength, 0));
  let at = 0;
  for (const piece of pieces) {
    joined.set(new Uint8Array(piece), at);
    at += piece.byteLength;
  }
  return joined;
}
