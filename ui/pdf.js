// pdf.js (vendor/pdfjs, Apache-2.0) reading a PDF through folders.read: only the byte ranges it needs, so a big book
// opens without loading the whole file. Covers and the reader's page cache are kept with storage.putFile.
import * as pdfjs from "./vendor/pdfjs/pdf.min.mjs";
import { call } from "./koldron.js";
import { readRange } from "./data.js";
import { DEFAULT_LIMIT_MB, coverFile, fileId, inPageCache, pageFile, pageWidth, sizesFile, toEvict, usage } from "./pagecache.js";

const vendor = new URL("./vendor/pdfjs/", import.meta.url).href;
const CHUNK = 256 * 1024;
const COVER_WIDTH = 240;

/** A PDF that hasn't opened by then is an error, not an endless wait. */
const OPEN_TIMEOUT_MS = 30_000;

// The page has an opaque origin, so a worker from a URL is refused, and the app's webview refuses module workers from
// a blob there too ("Refused to cross-origin redirects of the top-level worker script"); a classic blob worker works.
// So the worker's code is fetched by the page and run as a classic script: pdf.js's worker is self-contained and
// starts itself, and its one `export` line, which a classic script can't have, is taken out. One worker for every
// document, handed to each: pdf.js then leaves it running when a document is destroyed.
let worker = null;
const workerReady = (async () => {
  try {
    const code = (await (await fetch(`${vendor}pdf.worker.min.mjs`)).text()).replace(/export\s*\{[^}]*\}\s*;?\s*$/, "");
    const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
    worker = new pdfjs.PDFWorker({ port: new Worker(url) });
  } catch (e) {
    console.error("pdf.js worker:", e);
    pdfjs.GlobalWorkerOptions.workerSrc = `${vendor}pdf.worker.min.mjs`; // pdf.js then runs it on the page
  }
})();

class FolderTransport extends pdfjs.PDFDataRangeTransport {
  constructor(book, onError) {
    super(book.size, null);
    this.book = book;
    this.onError = onError;
  }
  // pdf.js takes exactly one answer per request.
  requestDataRange(begin, end) {
    readRange((start, length) => call("folders.read", this.book.folder, this.book.path, start, length), begin, end).then(
      (bytes) => this.onDataRange(begin, bytes),
      (e) => this.onError(e),
    );
  }
}

/** Opens a shown PDF (`{ folder, path, size }`); resolves to pdf.js's document. Call `destroy()` on it when done. */
export async function openPdf(book) {
  await workerReady;
  let task;
  let timer;
  const failed = new Promise((_, reject) => {
    task = pdfjs.getDocument({
      range: new FolderTransport(book, (e) => {
        reject(e);
        task.destroy();
      }),
      worker,
      rangeChunkSize: CHUNK,
      disableAutoFetch: true,
      disableStream: true,
      isEvalSupported: false,
      // Fonts and character maps are fetched by the page, not the worker (see above).
      useWorkerFetch: false,
      cMapUrl: `${vendor}cmaps/`,
      cMapPacked: true,
      standardFontDataUrl: `${vendor}standard_fonts/`,
    });
    timer = setTimeout(() => {
      reject(new Error("The PDF reader didn't answer."));
      task.destroy();
    }, OPEN_TIMEOUT_MS);
  });
  try {
    return await Promise.race([task.promise, failed]);
  } finally {
    clearTimeout(timer);
  }
}

/** Draws page `number` (from 1) `width` pixels wide as a JPEG. */
export async function renderJpeg(doc, number, width, signal) {
  const page = await doc.getPage(number);
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: width / base.width });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const task = page.render({ canvasContext: canvas.getContext("2d"), viewport });
  signal?.addEventListener("abort", () => task.cancel());
  await task.promise;
  return new Promise((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new Error("Couldn't draw the page."))), "image/jpeg", 0.85));
}

// --- Stored files -------------------------------------------------------------------------------------------------

/** What's in storage (name → { size, modified }), listed once per page and kept up to date. */
let index = null;
let limitMb = DEFAULT_LIMIT_MB;

async function files() {
  index ??= call("storage.listFiles").then(
    (list) => new Map(list.map((f) => [f.name, f])),
    () => new Map(), // unreadable: everything renders again
  );
  return index;
}

/** The page cache's size limit in MB (0: Off), as Settings has it. */
export function setCacheLimit(mb) {
  limitMb = mb ?? DEFAULT_LIMIT_MB;
}

async function getStored(name) {
  const known = await files();
  if (!known.has(name)) return null;
  const bytes = await call("storage.getFile", name).catch(() => null);
  if (!bytes) {
    known.delete(name);
    return null;
  }
  // Used counts as new, so eviction leaves it: written again at most once an hour.
  const file = known.get(name);
  if (inPageCache(name) && Date.now() - file.modified > 3600_000) putStored(name, bytes).catch(() => {});
  return bytes;
}

async function putStored(name, bytes) {
  const known = await files();
  await call("storage.putFile", name, bytes);
  known.set(name, { name, size: bytes.byteLength, modified: Date.now() });
  if (inPageCache(name)) await trim();
}

export async function deleteStored(names) {
  const known = await files();
  for (const name of names) {
    await call("storage.deleteFile", name);
    known.delete(name);
  }
}

/** Removes the pages used longest ago until the cache fits its limit; returns its usage. */
export async function trim() {
  const known = await files();
  await deleteStored(toEvict([...known.values()], limitMb));
  return usage([...known.values()]);
}

export async function clearCache() {
  const known = await files();
  await deleteStored([...known.keys()].filter(inPageCache));
  return usage([...known.values()]);
}

/** Every stored file's name. */
export async function storedNames() {
  return new Set((await files()).keys());
}

// --- Covers -------------------------------------------------------------------------------------------------------

/** Image links of covers, the most recently used last; at most COVER_LINKS, the oldest freed, so a big library
 *  doesn't keep every cover in memory. A cover already shown keeps showing. */
const COVER_LINKS = 300;
const links = new Map();
/** Covers being fetched or drawn, by id. */
const drawing = new Map();
/** Ids whose cover couldn't be made (a damaged PDF): not tried again until the next scan. */
const failed = new Set();
let running = 0;
const queue = [];

/** The cover's JPEG bytes: stored, else drawn (at most three at once) and stored. */
export function coverBytes(book) {
  const id = fileId(book);
  if (!drawing.has(id)) {
    const made = new Promise((resolve, reject) => {
      queue.push({ book, id, resolve, reject });
      pump();
    });
    drawing.set(id, made);
    made.finally(() => drawing.delete(id)).catch(() => {});
  }
  return drawing.get(id);
}

/** The cover of a shown PDF as an image URL. */
export function cover(book) {
  const id = fileId(book);
  if (failed.has(id)) return Promise.reject(new Error("Its cover couldn't be made."));
  let link = links.get(id);
  if (link) links.delete(id); // moves to the end: just used
  else {
    link = coverBytes(book).then((bytes) => URL.createObjectURL(new Blob([bytes], { type: "image/jpeg" })));
    link.catch(() => {
      if (links.get(id) === link) links.delete(id);
      failed.add(id);
    });
  }
  links.set(id, link);
  while (links.size > COVER_LINKS) {
    const [oldest, old] = links.entries().next().value;
    links.delete(oldest);
    old.then(URL.revokeObjectURL, () => {});
  }
  return link;
}

function pump() {
  while (running < 3 && queue.length) {
    const { book, id, resolve, reject } = queue.pop(); // newest first: what is on screen now
    running++;
    (async () => {
      let bytes = await getStored(coverFile(id));
      if (!bytes) {
        if (book.offline) throw new Error("Its folder can't be read.");
        const doc = await openPdf(book);
        try {
          bytes = await (await renderJpeg(doc, 1, COVER_WIDTH)).arrayBuffer();
        } finally {
          doc.destroy();
        }
        await putStored(coverFile(id), bytes).catch(() => {}); // drawn again next time
      }
      return bytes;
    })()
      .then(resolve, reject)
      .finally(() => {
        running--;
        pump();
      });
  }
}

/** Makes and stores the covers not stored yet, reporting `(done, total)`; no image links are made for them. */
export async function makeCovers(books, progress) {
  failed.clear(); // a scan tries them all again (a folder that's back)
  const known = await files();
  const missing = books.filter((b) => !b.offline && !known.has(coverFile(fileId(b))));
  let done = 0;
  progress(0, missing.length);
  await Promise.all(missing.map((b) => coverBytes(b).catch(() => {}).then(() => progress(++done, missing.length))));
}

// --- The reader's pages -------------------------------------------------------------------------------------------

/** Each page's height divided by its width, from the cache; null when not cached. */
export async function cachedSizes(book) {
  const bytes = await getStored(sizesFile(fileId(book)));
  if (!bytes) return null;
  try {
    const sizes = JSON.parse(new TextDecoder().decode(bytes));
    return Array.isArray(sizes) ? sizes : null;
  } catch {
    return null;
  }
}

/** Measures every page (each read from the file), then caches the sizes. */
export async function measureSizes(doc, book, signal) {
  const sizes = [];
  for (let i = 1; i <= doc.numPages; i++) {
    if (signal.aborted) return null;
    const view = (await doc.getPage(i)).getViewport({ scale: 1 });
    sizes.push(view.height / view.width);
  }
  if (limitMb > 0) putStored(sizesFile(fileId(book)), new TextEncoder().encode(JSON.stringify(sizes)).buffer).catch(() => {});
  return sizes;
}

/** How many pages a PDF has: from the cached sizes, else from the file. */
export async function pageCount(book) {
  const sizes = await cachedSizes(book);
  if (sizes) return sizes.length;
  const doc = await openPdf(book);
  try {
    return doc.numPages;
  } finally {
    doc.destroy();
  }
}

let rendering = 0;
const waiting = [];
const slot = () => (rendering < 2 ? (rendering++, Promise.resolve()) : new Promise((go) => waiting.push(go)));
const free = () => (waiting.length ? waiting.shift()() : rendering--);

/** Page `number` (from 1) at least `px` pixels wide (rounded up to a step) as an image URL, from the cache when it's
 *  there. `wanted()` is asked before drawing, so a page scrolled away meanwhile isn't drawn. */
export async function pageImage(doc, book, number, px, wanted) {
  const width = pageWidth(px);
  const name = pageFile(fileId(book), number, width);
  let bytes = await getStored(name);
  if (!bytes) {
    await slot();
    try {
      if (!wanted()) return null;
      bytes = await (await renderJpeg(doc, number, width)).arrayBuffer();
    } finally {
      free();
    }
    if (limitMb > 0) putStored(name, bytes.slice(0)).catch(() => {});
  }
  return URL.createObjectURL(new Blob([bytes], { type: "image/jpeg" }));
}

/** Page `number`'s words as `{ str, x, y, w, h }` (page units, `y` the baseline from the top), with the page's size.
 *  A scanned page has none. */
export async function pageWords(doc, number) {
  const page = await doc.getPage(number);
  const viewport = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  const items = content.items
    .filter((i) => typeof i.str === "string")
    .map((i) => {
      const t = pdfjs.Util.transform(viewport.transform, i.transform);
      return { str: i.str, x: t[4], y: t[5], w: i.width, h: Math.hypot(t[2], t[3]) };
    });
  return { items, width: viewport.width, height: viewport.height };
}

/** The part of page `number` inside a box (fractions of its width and height), drawn sharp as a PNG: at most `max`
 *  pixels on its longer side, and never more than four times the page's own size. */
export async function regionPng(doc, number, f, max = 1024) {
  const page = await doc.getPage(number);
  const base = page.getViewport({ scale: 1 });
  const [w, h] = [(f.x1 - f.x0) * base.width, (f.y1 - f.y0) * base.height];
  const scale = Math.min(4, max / Math.max(w, h));
  const viewport = page.getViewport({ scale, offsetX: -f.x0 * base.width * scale, offsetY: -f.y0 * base.height * scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
  const blob = await new Promise((done) => canvas.toBlob(done, "image/png"));
  if (!blob) throw new Error("Couldn't draw the picture.");
  return blob.arrayBuffer();
}

export function revealPdf(book) {
  return call("folders.reveal", book.folder, book.path);
}
