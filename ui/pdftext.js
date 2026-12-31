// Each PDF's text per page, kept so it's read once: its own text layer, and pages the AI read from images. Kept by the
// file's MD5 and size, so a moved PDF keeps its text and a changed one doesn't get its old text.
import { MAX_TEXT_CHARS, PDF_TEXT_PAGES, TEXT_END } from "./ai.js";
import { call } from "./koldron.js";

export const textFile = (md5, size) => `text-${md5}-${size}.json`;

/** The `{ md5, size }` in the file name of a kept text or index (pdfindex.js); null for another file. */
export function textFileOf(name) {
  const m = /^(?:text|index|indexpart)-([0-9a-f]+)-(\d+)\.json$/.exec(name);
  return m && { md5: m[1], size: Number(m[2]) };
}

/** What's kept under `name`: `{ total, layer, ai, sure? }`, lists by page from 0, null or absent where not read yet.
 *  `sure`: true where the AI's text is certainly that page's. Text written out along with a PDF file never is (the AI can
 *  put two pages under one line), nor is text kept before this was noted. */
export async function loadText(name) {
  const bytes = await call("storage.getFile", name);
  try {
    const kept = JSON.parse(new TextDecoder().decode(bytes));
    if (Number.isInteger(kept.total) && Array.isArray(kept.layer) && Array.isArray(kept.ai)) return kept;
  } catch {
    // none yet, or damaged: read again
  }
  return { total: 0, layer: [], ai: [] };
}

/** Keeps it. A failure only means reading again next time, so it doesn't fail the PDF. */
export function saveText(name, kept) {
  return call("storage.putFile", name, new TextEncoder().encode(JSON.stringify(kept)).buffer).catch((e) => console.error("Couldn't keep a PDF's text:", e));
}

/** The text from the first page on, up to what a prompt takes (MAX_TEXT_CHARS), and how many pages that took; null
 *  when a page it needs isn't read yet. */
export function promptText(pages, total) {
  let text = "";
  let n = 0;
  for (; n < total && text.length <= MAX_TEXT_CHARS; n++) {
    if (pages[n] == null) return null;
    text += `${pages[n]}\n`;
  }
  return n ? { text, pages: n } : null;
}

/** The text the AI read, when it's enough to go by: all a prompt takes, or at least the pages it writes out with a PDF
 *  file (`partial`: there are more). Else null. */
export function aiText({ ai, total }) {
  const all = promptText(ai, total);
  if (all) return { ...all, partial: false };
  let read = 0;
  while (read < total && ai[read] != null) read++;
  return read >= PDF_TEXT_PAGES ? { ...promptText(ai, read), partial: true } : null;
}

const PAGE_LINE = /^[ \t*#]*-{2,}[ \t]*Page[ \t]+(\d+)[ \t]*-{2,}[ \t*]*$/im;

/** Whether the AI's answer for `count` pages has a line for each, so its page numbers can be trusted. */
export const onePagePerLine = (answer, count) => count === 1 || (answer.match(new RegExp(PAGE_LINE, "gim")) ?? []).length === count;

/** The AI's answer for pages `from` to `to` as one text per page, by its "--- Page N ---" lines. Lines numbered
 *  otherwise (the numbers printed on the pages) count in order when there's one per page. Without usable lines, all of
 *  it goes to page `from`. */
export function splitPages(answer, from, to) {
  const count = to - from + 1;
  const [before, ...rest] = answer.split(PAGE_LINE);
  const numbers = rest.filter((_, i) => i % 2 === 0).map(Number);
  const texts = rest.filter((_, i) => i % 2 === 1);
  const pages = Array(count).fill("");
  const inRange = numbers.every((n, i) => n >= from && n <= to && (i === 0 || n > numbers[i - 1]));
  if (!numbers.length || (!inRange && numbers.length !== count)) {
    pages[0] = answer.trim();
    return pages;
  }
  numbers.forEach((n, i) => (pages[inRange ? n - from : i] = texts[i].trim()));
  if (before.trim()) pages[0] = `${before.trim()}\n${pages[0]}`.trim();
  return pages;
}

/** An answer with the text of pages 1 to `to` after it, split: `{ answer, pages }`. Without its end line it was cut
 *  off: the last page, maybe half, is then left out. No pages when there's no text. */
export function splitTextAnswer(full, to) {
  const at = full.search(PAGE_LINE);
  if (at < 0) return { answer: full, pages: [] };
  const answer = full.slice(0, at);
  const text = full.slice(at);
  const end = text.lastIndexOf(TEXT_END);
  let pages = [];
  if (end >= 0) pages = splitPages(text.slice(0, end), 1, to);
  else {
    const last = [...text.matchAll(new RegExp(PAGE_LINE, "gim"))].at(-1);
    const whole = Number(last[1]) - 1;
    if (whole >= 1 && whole < to) pages = splitPages(text.slice(0, last.index), 1, whole);
  }
  return { answer, pages: pages.some(Boolean) ? pages : [] };
}
