// What the AI gets of a PDF for each step of a Local PDF method, as Masters Companion's `ai_tag.rs` `prepare`, read
// with pdf.js and folders.read: the text, the file, or the pages read by the AI as text. And asking Kolly.
// `report(step)` says what's going on.
import { call } from "./koldron.js";
import { MAX_TEXT_CHARS, pagesTextPrompt, textNote, tooLittleText } from "./ai.js";
import { readRange } from "./data.js";
import { openPdf, renderJpeg } from "./pdf.js";

/** Pages are sent this wide to be read as text: body text must be readable. */
const PAGE_WIDTH = 1400;
/** At most this many pages per request: the answer (their text) stays well under the providers' answer limits. */
const BATCH_PAGES = 10;
/** The most page images (base64) in one request, under the providers' request limits. */
const MAX_BATCH_BYTES = 15 * 1024 * 1024;
/** Gemini and OpenAI take a PDF of up to 50 MB; base64 is a third bigger. */
const MAX_PDF_BYTES = 30 * 1024 * 1024;

/** A failure for the whole run (a wrong key, a daily limit, not signed in, Kolly gone): the run stops. */
export class RunError extends Error {}

/** Kolly's answer text to a prompt with `parts`. Throws a RunError for the whole run, else an Error for this PDF. */
export async function ask(prompt, parts) {
  let answer;
  try {
    answer = await call("addons.request", "kolly-ai", { type: "ask", prompt, parts });
  } catch (e) {
    throw new RunError(`Kolly didn't answer. ${e.message ?? e}`);
  }
  if (answer?.error) throw answer.error.scope === "run" ? new RunError(answer.error.message) : new Error(answer.error.message);
  return String(answer?.text ?? "");
}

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

/** The PDF's text layer, up to MAX_TEXT_CHARS, and how many pages that took. */
function readText(book, stopped) {
  return withPdf(book, async (doc) => {
    let text = "";
    let pages = 0;
    for (let i = 1; i <= doc.numPages && text.length <= MAX_TEXT_CHARS && !stopped(); i++) {
      const content = await (await doc.getPage(i)).getTextContent();
      text += `${content.items.map((item) => item.str ?? "").join(" ")}\n`;
      pages = i;
    }
    return { text, pages };
  });
}

/** Every page rendered and sent to the AI in batches, each answered with its text; the texts joined in page order. */
function readPages(book, report, stopped) {
  return withPdf(book, async (doc) => {
    const total = doc.numPages;
    let text = "";
    let batch = [];
    let size = 0;
    let from = 1;
    const send = async (to) => {
      report({ step: "reading", from, to, total });
      text += `${(await ask(pagesTextPrompt(from, to), batch)).trim()}\n`;
      [batch, size, from] = [[], 0, to + 1];
    };
    // shortcut: stops once there's more text than a prompt takes (MAX_TEXT_CHARS); read every page once the text is
    // kept for search (TODO.md, section 2).
    for (let i = 1; i <= total && text.length <= MAX_TEXT_CHARS && !stopped(); i++) {
      report({ step: "pages", done: i, total });
      const image = await base64(await renderJpeg(doc, i, PAGE_WIDTH));
      if (image.length > MAX_BATCH_BYTES) throw new Error(`Page ${i} is too large to send as an image.`);
      if (batch.length && (batch.length === BATCH_PAGES || size + image.length > MAX_BATCH_BYTES)) await send(i - 1);
      batch.push({ image, detail: "high" });
      size += image.length;
    }
    if (batch.length && !stopped()) await send(from + batch.length - 1);
    return text;
  });
}

/** `{ note, parts }` for Kolly's ask for one step (`filename`, `text`, `pdf` or `pages`): `parts` holds `{ pdf,
 *  fileName }` (base64). Throws this PDF's failure, or a RunError. `hybrid`: a step of Hybrid, which takes too little
 *  text as a failure. `stopped()` ends the work early (Stop). */
export async function prepare(step, book, report, stopped = () => false, hybrid = false) {
  if (step === "filename") return { note: "", parts: [] };
  if (book.offline) throw new Error("Its folder can't be read.");
  if (step === "text") {
    report({ step: "text" });
    const { text, pages } = await readText(book, stopped);
    if (hybrid && tooLittleText(text, pages)) throw new Error("This PDF has too little text: it's probably scanned.");
    return { note: textNote(text), parts: [] };
  }
  if (step === "pdf") {
    report({ step: "file" });
    if (book.size > MAX_PDF_BYTES) {
      const mb = (n) => Math.floor(n / 1024 / 1024);
      throw new Error(`This PDF is too large to send (${mb(book.size)} MB, at most ${mb(MAX_PDF_BYTES)} MB). Use "Text only" or "Hybrid" for it.`);
    }
    const bytes = await readRange((start, length) => call("folders.read", book.folder, book.path, start, length), 0, book.size);
    return { note: "The PDF file itself is attached.\n", parts: [{ pdf: await base64(bytes), fileName: book.path.split("/").pop() }] };
  }
  if (step === "pages") {
    const text = await readPages(book, report, stopped);
    if (text.replace(/\s/g, "").length < 50) throw new Error("The AI found (almost) no text on the PDF's pages.");
    return { note: textNote(text), parts: [] };
  }
  throw new Error(`"${step}" isn't a Local PDF method.`);
}
