import { describe, expect, it } from "vitest";
import { EMPTY, MAX_READ, filter, forgetFolder, fromBackup, merge, parseTags, readRange, sort, toBackup } from "./data.js";

const folders = [
  { id: "1", name: "Books" },
  { id: "2", name: "Maps" },
];
const scans = () => [
  ["1", [{ path: "Core/Rules.pdf", size: 10 }, { path: "b.PDF", size: 5 }]],
  ["2", [{ path: "b.pdf", size: 1 }]],
];

describe("local pdfs data", () => {
  it("adds new files once and keeps details of known ones", () => {
    const data = structuredClone(EMPTY);
    const first = merge(data, scans(), 1000);
    expect(first.map((b) => b.name)).toEqual(["Rules", "b", "b"]);
    data.books["1/b.PDF"].tags = ["map"];
    const again = merge(data, scans(), 2000);
    expect(again[1]).toMatchObject({ tags: ["map"], added: 1000 });
    forgetFolder(data, "1");
    expect(Object.keys(data.books)).toEqual(["2/b.pdf"]);
  });

  it("filters, sorts favourites first and parses tags", () => {
    const books = merge(structuredClone(EMPTY), scans(), 1);
    books[2].starred = true;
    books[0].tags = ["Rules"];
    expect(filter(books, { query: "rul" }).length).toBe(1);
    expect(filter(books, { tag: "Rules" })[0].path).toBe("Core/Rules.pdf");
    expect(filter(books, { folder: "2" }).length).toBe(1);
    expect(sort(books, "name").map((b) => b.key)).toEqual(["2/b.pdf", "1/b.PDF", "1/Core/Rules.pdf"]);
    expect(parseTags(" a, b ,A,, c")).toEqual(["a", "b", "c"]);
  });

  it("round-trips a backup and matches pdf-tag-simple's absolute paths", () => {
    const books = merge(structuredClone(EMPTY), scans(), 5000);
    books[0].tags = ["core"];
    books[0].trashed = true;
    const { matches, unmatched } = fromBackup(toBackup(books, folders, 9000), books, folders);
    expect(unmatched).toBe(0);
    expect(matches[0]).toEqual(["1/Core/Rules.pdf", expect.objectContaining({ name: "Rules", tags: ["core"], trashed: true, added: 5000 })]);

    const theirs = JSON.stringify({
      version: 1,
      books: [
        { path: "C:\\Users\\me\\Maps\\b.pdf", file_name: "Big map.pdf", tags: ["map", "map"], date_added: 3 },
        { path: "/elsewhere/none.pdf", file_name: "x.pdf" },
      ],
    });
    const result = fromBackup(theirs, books, folders);
    expect(result.unmatched).toBe(1);
    expect(result.matches).toEqual([["2/b.pdf", expect.objectContaining({ name: "Big map", tags: ["map"], added: 3000 })]]);
    expect(() => fromBackup("{}", books, folders)).toThrow("isn't a backup");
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
