// Continue reading, as Masters Companion's (pdf-tag-simple's): where the DM was in their last PDFs (the page, and the
// Library's filters at the time), and bookmarked ones, which are kept. Entries `{ key, page, pages, filters, savedAt,
// bookmarked }`, most recent first. Pure, tested in reading.test.js.

/** The last PDFs read that aren't bookmarked: these are kept. */
export const RECENT = 5;
/** A safety cap, not a real-world limit. */
export const MAX_BOOKMARKS = 20;

/** The bookmarked entries (up to MAX_BOOKMARKS) and the last RECENT others, most recent first. */
export function cap(list) {
  let bookmarks = 0;
  let recent = 0;
  return list.filter((e) => (e.bookmarked ? ++bookmarks <= MAX_BOOKMARKS : ++recent <= RECENT));
}

/** Notes where the DM is in a PDF: it moves to the front, keeping its bookmark. */
export function record(list, key, page, pages, filters, now) {
  const bookmarked = list.some((e) => e.key === key && e.bookmarked);
  const entry = { key, page: Math.max(1, Math.round(page) || 1), filters: filters ?? null, savedAt: now, bookmarked };
  if (pages) entry.pages = pages;
  return cap([entry, ...list.filter((e) => e.key !== key)]);
}

/** Bookmarks the PDF's entry, or takes its bookmark away (it may then drop out of the last few). */
export function bookmark(list, key, on) {
  return cap(list.map((e) => (e.key === key ? { ...e, bookmarked: on } : e)));
}

/** The entries whose PDF is still in the Library (not in the trash, not gone), with it: `[{ entry, book }]`. */
export function shownEntries(list, books) {
  const byKey = new Map(books.filter((b) => !b.trashed).map((b) => [b.key, b]));
  return list.flatMap((entry) => (byKey.has(entry.key) ? [{ entry, book: byKey.get(entry.key) }] : []));
}
