import { describe, expect, it } from "vitest";
import { EMPTY, MAX_READ, applyImport, forgetFolder, fromSaved, matchFolders, merge, migrate, parseBackup, planImport, readRange, searchEntries, toBackup } from "./data.js";

const folders = [
  { id: "1", name: "Books" },
  { id: "2", name: "Maps" },
];
const files = {
  1: [{ path: "Core/Rules.pdf", size: 10, modified: 7 }, { path: "b.PDF", size: 5, modified: 7 }],
  2: [{ path: "b.pdf", size: 1, modified: 7 }],
};
const scans = () => Object.entries(files);
const scanMap = () => new Map(scans());

describe("local pdfs data", () => {
  it("moves version 1 forward without losing details, and refuses what it can't read", () => {
    const v1 = { version: 1, books: { "1/a.pdf": { name: "A", added: 1, tags: ["x"], short: "", description: "", starred: true, trashed: false } } };
    const data = migrate(v1);
    expect(data).toMatchObject({ version: 2, books: v1.books, reading: [], view: {} });
    expect(migrate(null)).toEqual(EMPTY);
    expect(() => migrate({ version: 9, books: {} })).toThrow("can't be read");
    expect(() => migrate("x")).toThrow();
  });

  it("adds new files once, keeps details and notes size and modified time", () => {
    const data = structuredClone(EMPTY);
    const first = merge(data, scans(), 1000);
    expect(first.map((b) => b.name)).toEqual(["Rules", "b", "b"]);
    data.books["1/b.PDF"].tags = ["map"];
    files[1][1] = { ...files[1][1], size: 6, modified: 8 };
    const again = merge(data, scans(), 2000);
    expect(again[1]).toMatchObject({ tags: ["map"], added: 1000, size: 6, modified: 8, offline: false });
    files[1][1] = { path: "b.PDF", size: 5, modified: 7 };
  });

  it("marks PDFs gone at a scan, and shows the last scan's PDFs without reading the folders", () => {
    const data = structuredClone(EMPTY);
    merge(data, scans(), 1);
    data.books["1/b.PDF"].tags = ["map"];
    // b.PDF is gone from folder 1 at the next scan; its details stay, but it isn't shown, not even offline.
    merge(data, [["1", [files[1][0]]], ["2", files[2]]], 2);
    expect(data.books["1/b.PDF"]).toMatchObject({ missing: true, tags: ["map"] });
    const folders = [{ id: "1" }, { id: "2" }];
    expect(fromSaved(data, folders).map((b) => b.key)).toEqual(["1/Core/Rules.pdf", "2/b.pdf"]);
    expect(merge(data, [["1", new Error("gone")]], 3).map((b) => b.key)).toEqual(["1/Core/Rules.pdf"]);
    // It comes back with its details.
    merge(data, scans(), 4);
    expect(data.books["1/b.PDF"].missing).toBeUndefined();
    expect(fromSaved(data, folders).find((b) => b.key === "1/b.PDF")).toMatchObject({ tags: ["map"], offline: false });
  });

  it("keeps showing the PDFs of a folder that can't be read, and forgets a removed folder", () => {
    const data = structuredClone(EMPTY);
    merge(data, scans(), 1);
    data.reading = [{ key: "1/b.PDF" }, { key: "2/b.pdf" }];
    const offline = merge(data, [["1", new Error("gone")], ["2", files[2]]], 2);
    expect(offline.map((b) => [b.key, b.offline])).toEqual([["1/Core/Rules.pdf", true], ["1/b.PDF", true], ["2/b.pdf", false]]);
    expect(offline[0].path).toBe("Core/Rules.pdf");
    forgetFolder(data, "1");
    expect(Object.keys(data.books)).toEqual(["2/b.pdf"]);
    expect(data.reading).toEqual([{ key: "2/b.pdf" }]);
  });

  it("round-trips its own backup", () => {
    const data = structuredClone(EMPTY);
    const books = merge(data, scans(), 5000);
    books[0].tags = ["core"];
    books[0].trashed = true;
    const backup = parseBackup(toBackup(books, folders, 9000));
    expect(backup.folders).toEqual(["Books", "Maps"]);
    const plan = planImport(backup, books, folders, scanMap(), 1);
    expect([plan.matched, plan.unmatched, plan.missing]).toEqual([3, 0, []]);
    expect(plan.details.get("1/Core/Rules.pdf")).toEqual(expect.objectContaining({ name: "Rules", tags: ["core"], trashed: true, added: 5000 }));
  });

  it("matches a pdf-tag-simple backup's absolute folders by name and paths, and changes only the PDFs it matches", () => {
    const data = structuredClone(EMPTY);
    const books = merge(data, scans(), 5000);
    data.books["2/b.pdf"].tags = ["mine"];
    const theirs = JSON.stringify({
      version: 1,
      exported_at: 0,
      folders: ["D:\\Stuff\\Maps", "E:\\Library", "F:\\Elsewhere"],
      books: [
        { path: "D:\\Stuff\\Maps\\b.pdf", file_name: "Big map.pdf", tags: ["map", "Map"], date_added: 3, starred: true },
        { path: "E:\\Library\\Core\\Rules.pdf", file_name: "The Rules", short_description: "s", description: "d", hidden: true },
        { path: "E:\\Library\\Core\\Rules.pdf", file_name: "Twice.pdf" },
        { path: "F:\\Elsewhere\\x.pdf", file_name: "x.pdf" },
      ],
    });
    const backup = parseBackup(theirs);
    expect(backup.books.length).toBe(3);
    // "E:\Library" has another name, but its PDF's path is in Books; "F:\Elsewhere" matches nothing.
    expect(matchFolders(backup, folders, scanMap())).toEqual(new Map([["D:\\Stuff\\Maps", "2"], ["E:\\Library", "1"], ["F:\\Elsewhere", null]]));
    const plan = planImport(backup, books, folders, scanMap(), 42);
    expect([plan.matched, plan.unmatched, plan.missing]).toEqual([2, 1, ["F:\\Elsewhere"]]);
    expect(plan.details.get("2/b.pdf")).toEqual({ name: "Big map", added: 3000, tags: ["map"], short: "", description: "", starred: true, trashed: false });
    expect(plan.details.get("1/Core/Rules.pdf")).toMatchObject({ name: "The Rules", short: "s", description: "d", trashed: true, added: 0 });
    expect(plan.details.has("1/b.PDF")).toBe(false); // not in the backup
    data.books["1/b.PDF"].tags = ["kept"];
    applyImport(data, plan);
    expect(data.books["2/b.pdf"]).toMatchObject({ tags: ["map"], size: 1, modified: 7 });
    expect(data.books["1/b.PDF"]).toMatchObject({ name: "b", tags: ["kept"] });
  });

  it("refuses a file that isn't a backup", () => {
    expect(() => parseBackup("not json")).toThrow("isn't a Local PDF's or pdf-tag-simple backup");
    expect(() => parseBackup("{}")).toThrow();
    expect(() => parseBackup(JSON.stringify({ cards: [] }))).toThrow();
    expect(() => parseBackup(JSON.stringify({ books: [{ tags: [] }] }))).toThrow();
  });

  it("reads a large range in pieces and answers with one buffer", async () => {
    const calls = [];
    const read = async (start, length) => {
      calls.push([start, length]);
      return new Uint8Array(length).fill(calls.length).buffer;
    };
    const begin = 1000;
    const end = begin + 2 * MAX_READ + 5;
    const bytes = await readRange(read, begin, end);
    expect(calls).toEqual([[begin, MAX_READ], [begin + MAX_READ, MAX_READ], [begin + 2 * MAX_READ, 5]]);
    expect(bytes.byteLength).toBe(end - begin);
    expect([bytes[0], bytes[MAX_READ], bytes.at(-1)]).toEqual([1, 2, 3]);
  });
});

describe("searchEntries", () => {
  it("makes PDFs not in the trash findable, opening them in the reader", () => {
    const book = (key, extra) => ({ key, path: key.split("/").pop(), name: "", tags: [], short: "", description: "", trashed: false, ...extra });
    const entries = searchEntries([book("f/a/Tomb.pdf", { name: "Tomb of Doom", tags: ["swamp"], short: "A crypt", description: "x".repeat(30000) }), book("f/Old.pdf", { trashed: true }), book("f/Maps.pdf")], (b) => `id-${b.key}`);
    expect(entries.map((e) => [e.id, e.name, e.state])).toEqual([["id-f/a/Tomb.pdf", "Tomb of Doom", JSON.stringify({ pdf: "f/a/Tomb.pdf" })], ["id-f/Maps.pdf", "Maps", JSON.stringify({ pdf: "f/Maps.pdf" })]]);
    expect([entries[0].tags, entries[0].summary, entries[0].text.length]).toEqual([["swamp"], "A crypt", 20000]);
  });
});
