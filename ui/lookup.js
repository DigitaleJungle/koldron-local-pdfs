// Finding PDFs and reading their pages for Kolly's chat. A PDF is found by its name, tags and descriptions, and by its
// pages once their text is kept (pdftext.js) and its index once that is made (pdfindex.js); reading one keeps the text of
// all its pages, without any AI.
import { KINDS, indexFile, loadIndex, stateOf } from "./pdfindex.js";
import { fromSaved, migrate } from "./data.js";
import { call } from "./koldron.js";
import { knownMd5, md5Of, savedHashes } from "./md5.js";
import { fileId } from "./pagecache.js";
import { loadText, saveText, textFile, textFileOf } from "./pdftext.js";

/** PDFs in one answer, pages shown of each, and an excerpt's length. */
const FOUND = 15;
const PAGES = 3;
/** Index entries shown of each. */
const ENTRIES = 6;
const EXCERPT = 240;
/** Pages and characters of one read. */
const READ_PAGES = 12;
const READ_CHARS = 30_000;

const simple = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const wordsOf = (text) => [...new Set(simple(text).match(/[\p{L}\p{N}]{3,}/gu) ?? [])].slice(0, 30);
/** The longer of the two: a scan can have a line of text of its own on every page (a watermark). */
const pageText = (kept, i) => {
  const [layer, ai] = [kept.layer[i]?.trim() ?? "", kept.ai[i]?.trim() ?? ""];
  return ai.length > layer.length ? ai : layer;
};

/** How many of the words are in the text, each as the start of a word. */
function count(words, text) {
  const all = ` ${simple(text).replace(/[^\p{L}\p{N}]+/gu, " ")}`;
  return words.filter((w) => all.includes(` ${w}`)).length;
}

/** The pages with the most of the words, best first: `[{ page, hits }]`. */
function bestPages(words, kept) {
  const pages = [];
  for (let i = 0; i < kept.total; i++) {
    const hits = count(words, pageText(kept, i));
    if (hits) pages.push({ page: i + 1, hits });
  }
  return pages.sort((a, b) => b.hits - a.hits || a.page - b.page);
}

/** The text around the first of the words. */
function excerpt(words, text) {
  const flat = text.replace(/\s+/g, " ");
  const at = Math.min(...words.map((w) => simple(flat).indexOf(w)).filter((i) => i >= 0), flat.length);
  const start = Math.max(0, at - 60);
  return flat.slice(start, start + EXCERPT);
}

/** An index entry as Kolly gets it; `id`: its number in the PDF. */
const shownEntry = (book, entry, id) => ({ id, name: entry.name, kind: KINDS[entry.kind], page: entry.page, summary: entry.summary, state: stateOf(book, entry.page) });

/** The entries with the most of the words, best first: `[{ entry, id, hits }]`. */
const bestEntries = (words, entries) =>
  entries
    .map((entry, id) => ({ entry, id, hits: 3 * count(words, entry.name) + count(words, `${entry.summary} ${entry.keywords.join(" ")}`) }))
    .filter((c) => c.hits)
    .sort((a, b) => b.hits - a.hits);

/** The PDFs as the Library shows them, without the trash. */
export async function library() {
  const [saved, folders] = await Promise.all([call("storage.get"), call("folders.list")]);
  return fromSaved(migrate(saved), folders).filter((b) => !b.trashed);
}

/** What's said of a PDF in a list. */
const listed = (book) => ({ id: fileId(book), name: book.name, tags: book.tags.slice(0, 20), summary: (book.short || book.description).slice(0, EXCERPT), state: stateOf(book) });

/** The PDFs with these keys: `[{ id, name, tags, summary, state }]`. */
export async function details(keys) {
  return keys.length ? (await library()).filter((b) => keys.includes(b.key)).map(listed) : [];
}

/** `[{ id, name, tags, summary, state, textRead, pages: [{ page, excerpt, state }], entries: [{ id, name, kind, page, summary, state }] }]`, best first. `textRead`: its
 *  pages were searched too; `state`: where the Library tab opens it. `only`: the ids to search in, or null for all. */
// shortcut: reads every kept text for each search; keep an index when that gets slow (hundreds of PDFs read).
export async function find(text, only = null) {
  const words = wordsOf(text);
  if (!words.length) return [];
  const [books, files, hashes] = await Promise.all([library(), call("storage.listFiles"), savedHashes()]);
  const kept = new Set(files.map((f) => f.name).filter(textFileOf)); // texts and indexes
  const found = [];
  for (const book of books) {
    if (only && !only.includes(fileId(book))) continue;
    let score = 4 * count(words, book.name) + 3 * count(words, book.tags.join(" ")) + count(words, `${book.short} ${book.description}`);
    const md5 = knownMd5(book, hashes);
    const file = md5 && textFile(md5, book.size);
    const textRead = !!file && kept.has(file);
    let entries = [];
    if (md5 && kept.has(indexFile(md5, book.size))) {
      const made = await loadIndex(indexFile(md5, book.size));
      const best = bestEntries(words, made?.entries ?? []);
      score += count(words, made?.keywords.join(" ") ?? "") + (best[0]?.hits ?? 0);
      entries = best.slice(0, ENTRIES).map(({ entry, id }) => shownEntry(book, entry, id));
    }
    let pages = [];
    if (textRead) {
      const read = await loadText(file);
      const best = bestPages(words, read);
      if (best.length) score += 3 * best[0].hits;
      pages = best.slice(0, PAGES).map(({ page }) => ({ page, excerpt: excerpt(words, pageText(read, page - 1)), state: stateOf(book, page) }));
    }
    if (score) found.push({ score, ...listed(book), textRead, pages, entries });
  }
  return found.sort((a, b) => b.score - a.score).slice(0, FOUND).map(({ score, ...rest }) => rest);
}

/** The text of all the PDF's pages, read from its own text layer where it isn't kept yet. */
export async function wholeText(book) {
  const name = textFile(await md5Of(book), book.size);
  const kept = await loadText(name);
  if (kept.total && Array.from({ length: kept.total }, (_, i) => kept.layer[i]).every((t) => t != null)) return kept;
  const { openPdf } = await import("./pdf.js"); // only now: it starts pdf.js and its worker, and the background page is always open
  const doc = await openPdf(book);
  const layer = [];
  try {
    for (let i = 0; i < doc.numPages; i++) {
      const page = await doc.getPage(i + 1);
      layer[i] = (await page.getTextContent()).items.map((item) => item.str ?? "").join(" ");
      page.cleanup?.();
    }
  } finally {
    doc.destroy();
  }
  // What the AI read meanwhile (the Library tab tags PDFs) stays: only the text layer is added.
  const now = { ...(await loadText(name)), total: layer.length, layer };
  await saveText(name, now);
  return now;
}

/** `{ name, summary, state, total, pages: [{ page, text, state }], entries, scanned }`: the pages asked for, else those with the most of `words`, else
 *  the first ones; in page order. `entries`: the ones of those pages, as `find` gives them. `scanned`: no page has text, so it's probably scanned. */
export async function read(id, { words = "", pages = [] }) {
  const book = (await library()).find((b) => fileId(b) === id);
  if (!book) throw new Error("There is no such PDF.");
  const kept = await wholeText(book);
  const all = Array.from({ length: kept.total }, (_, i) => i + 1);
  const asked = (Array.isArray(pages) ? pages : []).filter((p) => all.includes(p));
  const wanted = wordsOf(String(words));
  const best = asked.length ? asked : wanted.length ? bestPages(wanted, kept).map((p) => p.page) : [];
  const chosen = [];
  let room = READ_CHARS;
  for (const page of (best.length ? best : all).slice(0, READ_PAGES)) {
    const text = pageText(kept, page - 1).slice(0, room);
    if (text) chosen.push({ page, text, state: stateOf(book, page) });
    room -= text.length;
    if (room <= 0) break;
  }
  const made = await loadIndex(indexFile(await md5Of(book), book.size));
  const entries = (made?.entries ?? []).map((entry, i) => shownEntry(book, entry, i)).filter((c) => chosen.some((p) => p.page === c.page));
  const { name, summary, state } = listed(book);
  return { name, summary, state, total: kept.total, pages: chosen.sort((a, b) => a.page - b.page), entries, scanned: all.every((p) => !pageText(kept, p - 1)) };
}
