// pdf.js (vendor/pdfjs, Apache-2.0) reading a PDF through folders.read: only the byte ranges it needs, so a big book
// opens without loading the whole file.
import * as pdfjs from "./vendor/pdfjs/pdf.min.mjs";
import { call } from "./koldron.js";
import { readRange } from "./data.js";

const vendor = new URL("./vendor/pdfjs/", import.meta.url).href;
const CHUNK = 256 * 1024;

// The page has an opaque origin, so a worker from a URL is refused; a blob worker that imports it is allowed.
try {
  const blob = new Blob([`import "${vendor}pdf.worker.min.mjs";`], { type: "text/javascript" });
  pdfjs.GlobalWorkerOptions.workerPort = new Worker(URL.createObjectURL(blob), { type: "module" });
} catch {
  pdfjs.GlobalWorkerOptions.workerSrc = `${vendor}pdf.worker.min.mjs`; // pdf.js then runs it on the page
}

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
export function openPdf(book) {
  let task;
  const failed = new Promise((_, reject) => {
    task = pdfjs.getDocument({
      range: new FolderTransport(book, (e) => {
        reject(e);
        task.destroy();
      }),
      rangeChunkSize: CHUNK,
      disableAutoFetch: true,
      disableStream: true,
      isEvalSupported: false,
      cMapUrl: `${vendor}cmaps/`,
      cMapPacked: true,
      standardFontDataUrl: `${vendor}standard_fonts/`,
    });
  });
  return Promise.race([task.promise, failed]);
}

/** Draws page `number` (from 1) `width` CSS pixels wide on a new canvas, sharp on this screen. */
export async function renderPage(doc, number, width, signal) {
  const page = await doc.getPage(number);
  const base = page.getViewport({ scale: 1 });
  const ratio = devicePixelRatio || 1;
  const viewport = page.getViewport({ scale: (width * ratio) / base.width });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const task = page.render({ canvasContext: canvas.getContext("2d"), viewport });
  signal?.addEventListener("abort", () => task.cancel());
  await task.promise;
  return canvas;
}

const COVER_WIDTH = 240;
const covers = new Map();
let running = 0;
const queue = [];

// shortcut: covers live in memory for this run only, drawn again next time; store them as files if that's too slow.
/** The cover of a shown PDF as an image URL; at most three are drawn at once. */
export function cover(book) {
  if (!covers.has(book.key)) {
    covers.set(
      book.key,
      new Promise((resolve, reject) => queue.push({ book, resolve, reject })).finally(() => {
        running--;
        pump();
      }),
    );
    pump();
  }
  return covers.get(book.key);
}

function pump() {
  while (running < 3 && queue.length) {
    const { book, resolve, reject } = queue.pop(); // newest first: what is on screen now
    running++;
    (async () => {
      const doc = await openPdf(book);
      try {
        const canvas = await renderPage(doc, 1, COVER_WIDTH / (devicePixelRatio || 1));
        const blob = await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.85));
        return URL.createObjectURL(blob);
      } finally {
        doc.destroy();
      }
    })().then(resolve, reject);
  }
}
