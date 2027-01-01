// The Library tab's sidebar filters, the filter box and the sorts, as Masters Companion's (pdf-tag-simple's). Pure
// functions, tested in filters.test.js. A shown PDF is `{ key, folder, name, tags, short, description, starred, added }`.

const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

/** The name as it sorts: no punctuation, no leading "the", "a" or "an". */
export function sortName(name) {
  return name
    .replace(/['’]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/^(the|an?) /i, "");
}

/** Alphabetical by `sortName`, falling back to the raw names. */
export const compareNames = (a, b) => collator.compare(sortName(a), sortName(b)) || collator.compare(a, b);

/** No filter set. `tags`: picked tags, lower case (a PDF needs all); `short`/`long`/`indexed`: "yes", "no" or null; `inIndex`: the
 *  keys of the PDFs indexed for Kolly. */
export const NO_FILTERS = { folder: null, tags: [], untaggedOnly: false, short: null, long: null, indexed: null, inIndex: new Set(), text: "" };

export function passes(b, f) {
  if (f.folder && b.folder !== f.folder) return false;
  if (f.untaggedOnly ? b.tags.length > 0 : !f.tags.every((tag) => b.tags.some((t) => t.toLowerCase() === tag))) return false;
  if (f.short && !!b.short.trim() !== (f.short === "yes")) return false;
  if (f.long && !!b.description.trim() !== (f.long === "yes")) return false;
  if (f.indexed && f.inIndex.has(b.key) !== (f.indexed === "yes")) return false;
  const text = [b.name, ...b.tags, b.short, b.description].join(" ").toLowerCase();
  return f.text.toLowerCase().split(/\s+/).filter(Boolean).every((w) => text.includes(w));
}

/** Lower-case tag → how many PDFs `f` would show with that tag added (picking a tag ends "No tags"). `shown`: `books` passing `f`. */
export function tagCountsInView(books, shown, f) {
  const pool = f.untaggedOnly ? books.filter((b) => passes(b, { ...f, untaggedOnly: false })) : shown;
  return new Map(tagCounts(pool).map((c) => [c.tag.toLowerCase(), c.count]));
}

/** Every tag in use (each spelling once, ignoring case) with how many PDFs have it, most used first. */
export function tagCounts(books) {
  const byLower = new Map();
  for (const tag of books.flatMap((b) => b.tags)) {
    const key = tag.toLowerCase();
    if (!byLower.has(key)) byLower.set(key, { tag, count: 0 });
    byLower.get(key).count++;
  }
  return [...byLower.values()].sort((a, b) => b.count - a.count || compareNames(a.tag, b.tag));
}

/** The chips to show: the 10 most used, 30 with Show more; a tag search shows every match. */
export function listedTags(counts, search, more) {
  const query = search.trim().toLowerCase();
  return query ? counts.filter((c) => c.tag.toLowerCase().includes(query)) : counts.slice(0, more ? 30 : 10);
}

export const SORTS = ["name", "added", "favourites"];

/** Where a sort starts: names A→Z; the newest and the favourites first. */
export const startsDescending = (key) => key !== "name";

/** The PDFs in this order; equal ones (same date, both favourites or not) by name, A→Z. */
export function sortPdfs(books, sort) {
  // Each sort name worked out once, not in every comparison (thousands of PDFs, on every keystroke in the filter).
  const names = new Map(books.map((b) => [b, sortName(b.name)]));
  const byName = (a, b) => collator.compare(names.get(a), names.get(b)) || collator.compare(a.name, b.name);
  const primary = sort.key === "name" ? byName : sort.key === "added" ? (a, b) => a.added - b.added : (a, b) => Number(a.starred) - Number(b.starred);
  const direction = sort.descending ? -1 : 1;
  return [...books].sort((a, b) => direction * primary(a, b) || byName(a, b));
}
