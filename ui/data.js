// The library's data, kept with storage.set: per PDF (keyed "<folder id>/<path in it>") its name, tags, descriptions,
// favourite, trash and first-seen time. Files are found by folders.scan; their details stay while the file is gone,
// so a file that comes back keeps them. Pure functions, tested in data.test.js.

export const EMPTY = { version: 1, books: {} };

export const keyOf = (folder, path) => `${folder}/${path}`;

/** The file name without its folders and ".pdf". */
export function stem(path) {
  return path.split("/").pop().replace(/\.pdf$/i, "");
}

/** Adds details for files seen for the first time; returns the shown PDFs, `{ key, folder, path, size, ...details }`. */
export function merge(data, scans, now) {
  const shown = [];
  for (const [folder, files] of scans) {
    for (const file of files) {
      const key = keyOf(folder, file.path);
      data.books[key] ??= { name: stem(file.path), added: now, tags: [], short: "", description: "", starred: false, trashed: false };
      shown.push({ key, folder, path: file.path, size: file.size, ...data.books[key] });
    }
  }
  return shown;
}

/** Forgets a folder's PDFs. */
export function forgetFolder(data, folder) {
  for (const key of Object.keys(data.books)) if (key.startsWith(`${folder}/`)) delete data.books[key];
}

/** Tags as typed: split on commas, trimmed, no empties or repeats (case-insensitive). */
export function parseTags(text) {
  const seen = new Set();
  return text
    .split(",")
    .map((t) => t.trim())
    .filter((t) => t && !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase()));
}

/** Shown PDFs matching the search (name, tags, short description, description), tag and favourites filter. */
export function filter(books, { query = "", tag = "", folder = "", starred = false, trashed = false }) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return books.filter((b) => {
    if (b.trashed !== trashed || (folder && b.folder !== folder) || (starred && !b.starred)) return false;
    if (tag && !b.tags.includes(tag)) return false;
    const text = [b.name, ...b.tags, b.short, b.description].join(" ").toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/** Favourites first, then by name or by newest. */
export function sort(books, by) {
  const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
  const order = by === "added" ? (a, b) => b.added - a.added || byName(a, b) : byName;
  return [...books].sort((a, b) => Number(b.starred) - Number(a.starred) || order(a, b));
}

// --- Backup, in pdf-tag-simple's format (as Masters Companion's) --------------------------------------------------
// The addon never knows where a folder is, so paths are written as "<folder name>/<path in it>", and an entry is
// matched to the PDF whose "<folder name>/<path>" ends its path: a pdf-tag-simple backup's absolute paths match too.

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
        file_name: /\.pdf$/i.test(b.name) ? b.name : `${b.name}.pdf`,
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

/** A backup's entries matched to shown PDFs: `{ matches: [[key, details]], unmatched }`. Throws on a file that isn't one. */
export function fromBackup(text, books, folders) {
  let backup;
  try {
    backup = JSON.parse(text);
  } catch {
    throw new Error("This file isn't a backup.");
  }
  if (!backup || !Array.isArray(backup.books)) throw new Error("This file isn't a backup.");
  const names = new Map(folders.map((f) => [f.id, f.name]));
  const byTail = new Map(books.map((b) => [`${names.get(b.folder) ?? b.folder}/${b.path}`.toLowerCase(), b]));
  const matches = [];
  let unmatched = 0;
  const used = new Set();
  for (const entry of backup.books) {
    if (typeof entry?.path !== "string") continue;
    const parts = entry.path.replace(/\\/g, "/").toLowerCase().split("/");
    // The longest tail that's a shown PDF, so "a/b/x.pdf" doesn't take "b/x.pdf" of another folder.
    let found;
    for (let i = 0; i < parts.length - 1 && !found; i++) found = byTail.get(parts.slice(i).join("/"));
    if (!found || used.has(found.key)) {
      unmatched++;
      continue;
    }
    used.add(found.key);
    const name = String(entry.file_name ?? "").trim().replace(/\.pdf$/i, "");
    matches.push([
      found.key,
      {
        name: name || stem(found.path),
        added: Math.max(0, Number(entry.date_added) || 0) * 1000 || found.added,
        tags: Array.isArray(entry.tags) ? parseTags(entry.tags.map(String).join(",")) : [],
        short: String(entry.short_description ?? ""),
        description: String(entry.description ?? ""),
        starred: entry.starred === true,
        trashed: entry.hidden === true,
      },
    ]);
  }
  return { matches, unmatched };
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
