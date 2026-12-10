// What the AI gets of a PDF for each Local PDF method, as Masters Companion's `ai_tag.rs` `prepare`, read with pdf.js
// and folders.read: the text, the cover, the first pages as images, or the file. `report(step)` says what's going on.
import { call } from "./koldron.js";
import { MAX_TEXT_CHARS, pagesNote, textNote } from "./ai.js";
import { readRange } from "./data.js";
import { coverBytes, openPdf, renderJpeg } from "./pdf.js";

/** Pages are sent this wide: enough to read titles and headings, and the request stays small. */
const PAGE_WIDTH = 512;
/** At most this many pages, from the start: cover, credits, contents and introduction say what a book is. */
const MAX_PAGES = 50;
/** The most page images (base64) for one PDF, under the providers' request limits. */
const MAX_PAGES_BYTES = 15 * 1024 * 1024;
/** Gemini and OpenAI take a PDF of up to 50 MB; base64 is a third bigger. */
const MAX_PDF_BYTES = 30 * 1024 * 1024;

/** Bytes as base64, without blocking the page on a big file. */
function base64(bytes) {
  return new Promise((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result).slice(String(reader.result).indexOf(",") + 1));
    reader.onerror = () => fail(reader.error ?? new Error("Couldn't read the file."));
    reader.readAsDataURL(new Blob([bytes]));
  });
}

async function withPdf(book, use) {
  const doc = await openPdf(book);
  try {
    return await use(doc);
  } finally {
    doc.destroy();
  }
}

/** `{ note, parts }` for Kolly's ask: `parts` holds `{ image }` and `{ pdf, fileName }` (base64). Throws this PDF's
 *  failure. `stopped()` ends the work early (Stop). */
export async function prepare(method, book, report, stopped = () => false) {
  if (method === "filename") return { note: "", parts: [] };
  if (book.offline) throw new Error("Its folder can't be read.");
  if (method === "text") {
    report({ step: "text" });
    const text = await withPdf(book, async (doc) => {
      let out = "";
      for (let i = 1; i <= doc.numPages && out.length <= MAX_TEXT_CHARS && !stopped(); i++) {
        const content = await (await doc.getPage(i)).getTextContent();
        out += `${content.items.map((item) => item.str ?? "").join(" ")}\n`;
      }
      return out;
    });
    return { note: textNote(text), parts: [] };
  }
  if (method === "thumbnail") {
    report({ step: "cover" });
    return { note: "The attached image is the PDF's cover.\n", parts: [{ image: await base64(await coverBytes(book)) }] };
  }
  if (method === "pages") {
    return withPdf(book, async (doc) => {
      const sending = Math.min(doc.numPages, MAX_PAGES);
      const parts = [];
      let size = 0;
      for (let i = 1; i <= sending && !stopped(); i++) {
        report({ step: "pages", done: i, total: sending });
        const image = await base64(await renderJpeg(doc, i, PAGE_WIDTH));
        if (size + image.length > MAX_PAGES_BYTES) break;
        size += image.length;
        parts.push({ image });
      }
      if (!parts.length) throw new Error('This PDF\'s first page is too large to send as an image. Use "Filename + PDF text" for it.');
      return { note: pagesNote(parts.length, doc.numPages), parts };
    });
  }
  if (method === "pdf") {
    report({ step: "file" });
    if (book.size > MAX_PDF_BYTES) {
      const mb = (n) => Math.floor(n / 1024 / 1024);
      throw new Error(`This PDF is too large to send (${mb(book.size)} MB, at most ${mb(MAX_PDF_BYTES)} MB). Use "Filename + PDF text" for it.`);
    }
    const bytes = await readRange((start, length) => call("folders.read", book.folder, book.path, start, length), 0, book.size);
    return { note: "The PDF file itself is attached.\n", parts: [{ pdf: await base64(bytes), fileName: book.path.split("/").pop() }] };
  }
  throw new Error(`"${method}" isn't a Local PDF method.`);
}
