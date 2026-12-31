// What the AI gets of a PDF for each step of a Local PDF method, as Masters Companion's `ai_tag.rs` `prepare`, read
// with pdf.js and folders.read: the text, the file, or the pages read by the AI as text. And asking Kolly.
// `report(step)` says what's going on.
import { call } from "./koldron.js";
import { PDF_TEXT_PAGES, pagesTextPrompt, textNote, tooLittleText } from "./ai.js";
import { readRange } from "./data.js";
import { md5Of } from "./md5.js";
import { openPdf, renderJpeg } from "./pdf.js";
import { aiText, loadText, onePagePerLine, promptText, saveText, splitPages, splitTextAnswer, textFile } from "./pdftext.js";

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

/** The PDF's text, up to what a prompt takes, and how many pages that took: as the AI read it before (`byAi`), else its
 *  text layer. Pages read now are kept. */
async function readText(book, stopped) {
  const name = textFile(await md5Of(book), book.size);
  const kept = await loadText(name);
  const read = aiText(kept);
  if (read) return { ...read, byAi: true };
  if (!promptText(kept.layer, kept.total)) {
    await withPdf(book, async (doc) => {
      kept.total = doc.numPages;
      for (let i = 0; i < kept.total && !promptText(kept.layer, kept.total) && !stopped(); i++) {
        if (kept.layer[i] != null) continue;
        const content = await (await doc.getPage(i + 1)).getTextContent();
        kept.layer[i] = content.items.map((item) => item.str ?? "").join(" ");
      }
    });
    await saveText(name, kept);
  }
  const layer = promptText(kept.layer, kept.total);
  if (!layer) throw new Error("Stopped.");
  return layer;
}

/** The pages rendered and sent to the AI in batches, each answered with its text, up to what a prompt takes; the texts
 *  joined in page order. Each batch is kept as it comes in, so a later run goes on from there. `all`: every page, and
 *  it throws when the AI gave no text for some. */
export async function readPages(book, report, stopped, all = false) {
  const name = textFile(await md5Of(book), book.size);
  const kept = await loadText(name);
  const everyPage = () => kept.total > 0 && Array.from({ length: kept.total }, (_, i) => kept.ai[i]).every((t) => t != null);
  const enough = () => (all ? everyPage() : promptText(kept.ai, kept.total));
  if (!enough()) {
    await withPdf(book, async (doc) => {
      const total = (kept.total = doc.numPages);
      let batch = [];
      let size = 0;
      const send = async (to) => {
        if (!batch.length) return;
        const from = to - batch.length + 1;
        report({ step: "reading", from, to, total });
        const answer = await ask(pagesTextPrompt(from, to), batch);
        [batch, size] = [[], 0];
        if (!answer.trim()) return; // nothing read: not kept, so another run tries these pages again (blank pages are kept)
        const sure = onePagePerLine(answer, to - from + 1);
        kept.sure ??= [];
        splitPages(answer, from, to).forEach((text, i) => {
          kept.ai[from - 1 + i] = text;
          kept.sure[from - 1 + i] = sure;
        });
        await saveText(name, kept);
      };
      for (let i = 1; i <= total && !stopped(); i++) {
        if (kept.ai[i - 1] != null) {
          await send(i - 1);
          continue;
        }
        report({ step: "pages", done: i, total });
        const image = await base64(await renderJpeg(doc, i, PAGE_WIDTH));
        if (image.length > MAX_BATCH_BYTES) throw new Error(`Page ${i} is too large to send as an image.`);
        if (batch.length === BATCH_PAGES || size + image.length > MAX_BATCH_BYTES) {
          await send(i - 1);
          if (enough()) return;
        }
        batch.push({ image, detail: "high", label: `Page ${i}` });
        size += image.length;
      }
      if (!stopped()) await send(total);
    });
  }
  if (all && !stopped() && !everyPage()) throw new Error("The AI didn't read all pages. Try again: it goes on with those left.");
  return promptText(kept.ai, kept.total)?.text ?? Array.from(kept.ai, (text) => text ?? "").join("\n");
}

/** What to ask the AI to write out along with a PDF file, for a PDF without (enough) text: `{ textPages, keep(answer) }`,
 *  `keep` keeps the text and gives the answer without it. Nothing when there's text already, or it can't be told. */
async function textToAsk(book, stopped) {
  try {
    const { text, pages, byAi } = await readText(book, stopped);
    if (byAi || !tooLittleText(text, pages)) return {};
    const name = textFile(await md5Of(book), book.size);
    const textPages = Math.min((await loadText(name)).total, PDF_TEXT_PAGES);
    return {
      textPages,
      async keep(full) {
        const { answer, pages: texts } = splitTextAnswer(full, textPages);
        if (texts.length) {
          const kept = await loadText(name);
          texts.forEach((t, i) => (kept.ai[i] ??= t));
          await saveText(name, kept);
        }
        return answer;
      },
    };
  } catch (e) {
    console.error("Couldn't tell whether the PDF has text:", e);
    return {}; // the AI may still read the file
  }
}

/** `{ note, parts }` for Kolly's ask for one step (`filename`, `text`, `pdf` or `pages`): `parts` holds `{ pdf,
 *  fileName }` (base64); for `pdf` also what textToAsk gives. Throws this PDF's failure, or a RunError. `hybrid`: a step of Hybrid, which takes too little
 *  text as a failure. `stopped()` ends the work early (Stop). */
export async function prepare(step, book, report, stopped = () => false, hybrid = false) {
  if (step === "filename") return { note: "", parts: [] };
  if (book.offline) throw new Error("Its folder can't be read.");
  if (step === "text") {
    report({ step: "text" });
    const { text, pages, byAi, partial } = await readText(book, stopped);
    if (hybrid && !byAi && tooLittleText(text, pages)) throw new Error("This PDF has too little text: it's probably scanned.");
    return { note: textNote(text, partial), parts: [] };
  }
  if (step === "pdf") {
    report({ step: "file" });
    if (book.size > MAX_PDF_BYTES) {
      const mb = (n) => Math.floor(n / 1024 / 1024);
      throw new Error(`This PDF is too large to send (${mb(book.size)} MB, at most ${mb(MAX_PDF_BYTES)} MB). Use "Text only" or "Hybrid" for it.`);
    }
    const bytes = await readRange((start, length) => call("folders.read", book.folder, book.path, start, length), 0, book.size);
    return { note: "The PDF file itself is attached.\n", parts: [{ pdf: await base64(bytes), fileName: book.path.split("/").pop() }], ...(await textToAsk(book, stopped)) };
  }
  if (step === "pages") {
    const text = await readPages(book, report, stopped);
    if (text.replace(/\s/g, "").length < 50) throw new Error("The AI found (almost) no text on the PDF's pages.");
    return { note: textNote(text), parts: [] };
  }
  throw new Error(`"${step}" isn't a Local PDF method.`);
}
