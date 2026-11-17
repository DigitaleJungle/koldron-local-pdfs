import { describe, expect, it } from "vitest";
import { NO_FILTERS, listedTags, passes, sortPdfs, tagCounts, tagUnavailable } from "./filters.js";

const pdf = (name, tags = [], short = "", description = "", folder = "1") => ({ key: `${folder}/${name}.pdf`, folder, name, added: 0, tags, short, description, starred: false });
const names = (books, f) => books.filter((b) => passes(b, { ...NO_FILTERS, ...f })).map((b) => b.name);

const lair = pdf("Dragon Lair", ["Maps", "Dragons"], "A red dragon's cave");
const town = pdf("Town", ["Maps"], "", "Streets and shops", "2");
const notes = pdf("Notes");
const all = [lair, town, notes];

describe("Local PDF's filters", () => {
  it("show everything when nothing is set", () => {
    expect(names(all, {})).toEqual(["Dragon Lair", "Town", "Notes"]);
  });

  it("need every picked tag, ignoring case", () => {
    expect(names(all, { tags: ["maps"] })).toEqual(["Dragon Lair", "Town"]);
    expect(names(all, { tags: ["maps", "dragons"] })).toEqual(["Dragon Lair"]);
  });

  it("with No tags, show only untagged PDFs whatever tags are picked", () => {
    expect(names(all, { untaggedOnly: true, tags: ["maps"] })).toEqual(["Notes"]);
  });

  it("filter on having a short description or a description", () => {
    expect(names(all, { short: "yes" })).toEqual(["Dragon Lair"]);
    expect(names(all, { short: "no", long: "no" })).toEqual(["Notes"]);
    expect(names(all, { long: "yes" })).toEqual(["Town"]);
  });

  it("match every typed word in the name, tags or descriptions", () => {
    expect(names(all, { text: "red CAVE" })).toEqual(["Dragon Lair"]);
    expect(names(all, { text: "maps shops" })).toEqual(["Town"]);
  });

  it("keep to a folder", () => {
    expect(names(all, { folder: "2" })).toEqual(["Town"]);
  });

  it("grey out a tag that would leave nothing, only once tags are picked", () => {
    const shown = new Set(["maps", "dragons"]);
    const f = { ...NO_FILTERS, tags: ["maps"] };
    expect(tagUnavailable("Dragons", f, shown)).toBe(false);
    expect(tagUnavailable("Lore", f, shown)).toBe(true);
    expect(tagUnavailable("Lore", NO_FILTERS, shown)).toBe(false);
    expect(tagUnavailable("Lore", { ...f, untaggedOnly: true }, shown)).toBe(false);
  });

  it("count tags most used first, one spelling each, and list 10, 30 or every match", () => {
    expect(tagCounts([...all, pdf("X", ["maps", "Lore"])])).toEqual([
      { tag: "Maps", count: 3 },
      { tag: "Dragons", count: 1 },
      { tag: "Lore", count: 1 },
    ]);
    const counts = Array.from({ length: 40 }, (_, i) => ({ tag: `t${i}`, count: 40 - i }));
    expect(listedTags(counts, "", false).length).toBe(10);
    expect(listedTags(counts, "", true).length).toBe(30);
    expect(listedTags(counts, " T3", false).map((c) => c.tag)).toEqual(["t3", "t30", "t31", "t32", "t33", "t34", "t35", "t36", "t37", "t38", "t39"]);
  });
});

describe("sorting Local PDF's", () => {
  const at = (name, added, starred = false) => ({ ...pdf(name), added, starred });
  const books = [at("Bestiary", 2), at("atlas", 3, true), at("Codex", 1, true)];
  const order = (key, descending) => sortPdfs(books, { key, descending }).map((b) => b.name);

  it("by name, leaving out punctuation and a leading the, a or an", () => {
    const named = ["The Citadel Oracle Deck", "Angelarium", "A Bestiary", "An Atlas", "'Zine"].map((n) => at(n, 0));
    expect(sortPdfs(named, { key: "name", descending: false }).map((b) => b.name)).toEqual(["Angelarium", "An Atlas", "A Bestiary", "The Citadel Oracle Deck", "'Zine"]);
  });

  it("by name, both ways", () => {
    expect(order("name", false)).toEqual(["atlas", "Bestiary", "Codex"]);
    expect(order("name", true)).toEqual(["Codex", "Bestiary", "atlas"]);
  });

  it("by date added: newest first, or oldest first", () => {
    expect(order("added", true)).toEqual(["atlas", "Bestiary", "Codex"]);
    expect(order("added", false)).toEqual(["Codex", "Bestiary", "atlas"]);
  });

  it("favourites first or last, each group by name", () => {
    expect(order("favourites", true)).toEqual(["atlas", "Codex", "Bestiary"]);
    expect(order("favourites", false)).toEqual(["Bestiary", "atlas", "Codex"]);
  });
});
