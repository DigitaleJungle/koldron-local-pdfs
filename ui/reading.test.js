import { describe, expect, it } from "vitest";
import { MAX_BOOKMARKS, RECENT, bookmark, record, shownEntries } from "./reading.js";

const keys = (list) => list.map((e) => e.key);
const readMany = (list, prefix, count) => {
  for (let i = 0; i < count; i++) list = record(list, `${prefix}${i}`, 1, 10, null, i);
  return list;
};

describe("Continue reading", () => {
  it("keeps the last few, most recent first, and moves one read again to the front", () => {
    let list = readMany([], "p", RECENT + 2);
    expect(keys(list)).toEqual(["p6", "p5", "p4", "p3", "p2"]);
    list = record(list, "p3", 12, 300, { text: "x" }, 99);
    expect(list[0]).toEqual({ key: "p3", page: 12, pages: 300, filters: { text: "x" }, savedAt: 99, bookmarked: false });
    expect(keys(list)).toEqual(["p3", "p6", "p5", "p4", "p2"]);
  });

  it("keeps a bookmark whatever else is read, and while reading on in it", () => {
    let list = record([], "fav", 3, 10, null, 0);
    list = bookmark(list, "fav", true);
    list = readMany(list, "p", 10);
    expect(keys(list)).toContain("fav");
    list = record(list, "fav", 4, 10, null, 50);
    expect(list[0]).toMatchObject({ key: "fav", page: 4, bookmarked: true });
    expect(list.filter((e) => !e.bookmarked).length).toBe(RECENT);
  });

  it("drops an unbookmarked entry past the last few, and caps bookmarks", () => {
    let list = readMany([], "p", RECENT);
    list = bookmark(list, "p0", true); // the oldest
    list = record(list, "new", 1, 1, null, 9);
    expect(keys(list)).toContain("p0");
    list = bookmark(list, "p0", false);
    expect(keys(list)).not.toContain("p0");
    let marks = [];
    for (let i = 0; i < MAX_BOOKMARKS + 3; i++) marks = bookmark(record(marks, `b${i}`, 1, 1, null, i), `b${i}`, true);
    expect(marks.length).toBe(MAX_BOOKMARKS);
  });

  it("leaves out PDFs in the trash or gone", () => {
    const list = readMany([], "p", 3);
    const books = [{ key: "p0", trashed: false }, { key: "p1", trashed: true }];
    expect(shownEntries(list, books).map((x) => x.book.key)).toEqual(["p0"]);
  });
});
