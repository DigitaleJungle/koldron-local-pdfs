// Tag rules shared by the tag fields, Edit tags and backups, as Masters Companion's. Pure, tested in tags.test.js.
import { compareNames } from "./filters.js";

const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Trimmed, without empties, each tag once (ignoring case; the first spelling wins). */
export function cleanTags(tags) {
  const clean = [];
  for (const raw of tags) {
    const tag = String(raw).trim();
    if (tag && !clean.some((t) => same(t, tag))) clean.push(tag);
  }
  return clean;
}

/** A tag as typed: trimmed, without a trailing comma, inner spaces collapsed. */
export const tidyTag = (raw) => raw.trim().replace(/,$/, "").replace(/\s+/g, " ").trim();

/** `tags` with `raw` added (tidied), unless it's empty or already there. */
export function addTag(tags, raw) {
  const tag = tidyTag(raw);
  return tag && !tags.some((t) => same(t, tag)) ? [...tags, tag] : tags;
}

/** The tag field's list: tags in use that aren't in the field yet and contain what's typed, 50 at most. */
export function suggest(all, inField, typed) {
  const query = typed.trim().toLowerCase();
  return all.filter((s) => !inField.some((t) => same(t, s)) && s.toLowerCase().includes(query)).slice(0, 50);
}

/** A PDF's tags after Edit tags: `add` added, then `remove` taken away (ignoring case). */
export function applyTags(tags, add, remove) {
  return cleanTags([...tags, ...cleanTags(add)].filter((t) => !remove.some((r) => same(r, t))));
}

/** The tags on these PDFs, each with how many have it, alphabetical: `[[tag, count]]`. */
export function tagsOn(books) {
  const count = new Map();
  for (const tag of books.flatMap((b) => b.tags)) count.set(tag, (count.get(tag) ?? 0) + 1);
  return [...count].sort((a, b) => compareNames(a[0], b[0]));
}
