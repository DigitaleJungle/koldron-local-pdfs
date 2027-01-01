// Makes a PDF's index (pdfindex.js): reads all its pages, and has the AI go through them a part at a time.
import { tooLittleText } from "./ai.js";
import { ask, readPages } from "./aicontent.js";
import { indexFile, indexPrompt, joinIndex, loadIndex, partFile, readIndex } from "./pdfindex.js";
import { call } from "./koldron.js";
import { wholeText } from "./lookup.js";
import { md5Of } from "./md5.js";
import { loadText, textFile } from "./pdftext.js";

/** The text of one request, in characters: small enough that the AI doesn't skip things, and its answer isn't cut off. */
const PART_CHARS = 40_000;

/** Each page's text, and whether its number is certain: `[{ text, sure }]`. A scan's pages are read by the AI. */
async function pagesOf(book, report, stopped) {
  report({ step: "text" });
  let kept = await wholeText(book);
  // A scan can have a line of text on every page (a watermark): what the AI reads goes first then.
  const scan = tooLittleText(kept.layer);
  if (scan) {
    await readPages(book, report, stopped, true);
    kept = await loadText(textFile(await md5Of(book), book.size));
  }
  return Array.from({ length: kept.total }, (_, i) => {
    const [layer, ai] = [kept.layer[i]?.trim(), kept.ai[i]?.trim()];
    const byAi = scan ? !!ai : !layer;
    return { text: (byAi ? ai : layer) || "", sure: !byAi || !!kept.sure?.[i] };
  });
}

const save = (name, kept) => call("storage.putFile", name, new TextEncoder().encode(JSON.stringify(kept)).buffer);

/** Makes and keeps the PDF's index: `{ entries, requests }`, how many, and the AI requests that made them. Each part is
 *  kept as it comes in, so a run that stops goes on from there. Throws this PDF's failure, or a RunError; null when `stopped()`. `again`: also when it
 *  has an index, which the new one replaces once it's complete. */
export async function makeIndex(book, vocabulary, report, stopped, again = false) {
  if (book.offline) throw new Error("Its folder can't be read.");
  const md5 = await md5Of(book);
  const [name, part] = [indexFile(md5, book.size), partFile(md5, book.size)];
  const before = again ? null : await loadIndex(name); // a copy of a PDF that has it, or one moved since
  if (before?.entries.length) return { entries: before.entries.length, requests: 0 };
  const pages = await pagesOf(book, report, stopped);
  if (stopped()) return null;
  if (pages.every((p) => !p.text)) throw new Error("There's no text on the PDF's pages.");
  let made = (await loadIndex(part)) ?? { next: 0, keywords: [], entries: [] };
  let requests = 0;
  while (made.next < pages.length) {
    let [text, end] = ["", made.next];
    while (end < pages.length && (!text || text.length + pages[end].text.length <= PART_CHARS)) {
      if (pages[end].text) text += `--- Page ${end + 1} ---\n${pages[end].text}\n`;
      end++;
    }
    let found = { keywords: [], entries: [] };
    if (text) {
      const [from, to] = [made.next + 1, end];
      report({ step: "index", from, to, total: pages.length });
      const answer = await ask(indexPrompt({ name: book.name, text, vocabulary }), []);
      requests++;
      found = readIndex(answer, { from, to, sure: (page) => pages[page - 1].sure });
    }
    made = { next: end, ...joinIndex(made, found) };
    if (end === pages.length) break;
    await save(part, made);
    if (stopped()) return null;
  }
  if (!made.entries.length) {
    await call("storage.deleteFile", part); // another run reads its answers anew
    throw new Error("The AI found nothing in it to index.");
  }
  await save(name, { keywords: made.keywords, entries: made.entries });
  await call("storage.deleteFile", part);
  return { entries: made.entries.length, requests };
}
