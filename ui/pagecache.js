// The files the addon keeps with storage.putFile: covers, and the reader's page cache (rendered pages and each PDF's
// page sizes), as Masters Companion's. A file's name holds a hash of the PDF's folder, path, size and modified time,
// so a PDF that changes on disk simply stops matching its old files. Pure, tested in pagecache.test.js.

/** Page widths are rounded up to a multiple of this, so nearby zooms and window sizes share cached pages. */
export const WIDTH_STEP = 200;
/** No page renders wider than this. */
export const MAX_PAGE_WIDTH = 4000;
/** The Size limit choices in MB; 0 is Off. */
export const LIMITS_MB = [0, 256, 512, 1024, 2048, 5120];
export const DEFAULT_LIMIT_MB = 1024;

/** A short, stable hash of a text (cyrb53), as 14 hex digits. */
export function hash(text) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, "0");
}

/** The id of a PDF as it is on disk now. */
export const fileId = (book) => hash(`${book.folder}\n${book.path}\n${book.size}\n${book.modified ?? 0}`);

export const pageWidth = (px) => Math.min(MAX_PAGE_WIDTH, Math.ceil(Math.max(1, px) / WIDTH_STEP) * WIDTH_STEP);
export const pageFile = (id, page, width) => `page-${id}-${page}-${width}.jpg`;
export const sizesFile = (id) => `sizes-${id}.json`;
export const coverFile = (id) => `cover-${id}.jpg`;

/** Pages and page sizes; covers aren't part of the page cache. */
export const inPageCache = (name) => name.startsWith("page-") || name.startsWith("sizes-");

/** How many files the page cache holds, and their bytes. */
export function usage(files) {
  const pages = files.filter((f) => inPageCache(f.name));
  return { files: pages.length, bytes: pages.reduce((n, f) => n + f.size, 0) };
}

/** The page cache files to remove to fit `limitMb`: the least recently used (oldest `modified`) first. */
export function toEvict(files, limitMb) {
  const pages = files.filter((f) => inPageCache(f.name)).sort((a, b) => a.modified - b.modified);
  const limit = limitMb * 1024 * 1024;
  let total = pages.reduce((n, f) => n + f.size, 0);
  const out = [];
  for (const f of pages) {
    if (total <= limit) break;
    out.push(f.name);
    total -= f.size;
  }
  return out;
}

/** Covers of PDFs no longer known (ids not in `ids`), to remove. */
export const staleCovers = (files, ids) => files.filter((f) => f.name.startsWith("cover-") && !ids.has(f.name.slice(6, -4))).map((f) => f.name);
