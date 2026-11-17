import { describe, expect, it } from "vitest";
import { coverFile, fileId, hash, pageFile, pageWidth, sizesFile, staleCovers, toEvict, usage } from "./pagecache.js";

const MB = 1024 * 1024;

describe("the page cache", () => {
  it("names files from a stable hash that changes when the PDF does", () => {
    const book = { folder: "f1", path: "Core/Rules.pdf", size: 10, modified: 5 };
    expect(fileId(book)).toBe(fileId({ ...book }));
    expect(fileId(book)).not.toBe(fileId({ ...book, modified: 6 }));
    expect(fileId(book)).not.toBe(fileId({ ...book, size: 11 }));
    expect(fileId(book)).not.toBe(fileId({ ...book, folder: "f2" }));
    expect(hash("x")).toMatch(/^[0-9a-f]{14}$/);
    for (const name of [pageFile(fileId(book), 3, 1600), sizesFile("a"), coverFile("a")]) expect(name).toMatch(/^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/);
  });

  it("rounds widths up in 200 px steps, at most 4000", () => {
    expect([pageWidth(1), pageWidth(200), pageWidth(201), pageWidth(9999)]).toEqual([200, 200, 400, 4000]);
  });

  it("removes the least recently used pages first, never covers", () => {
    const files = [
      { name: "page-a-1-200.jpg", size: MB, modified: 3 },
      { name: "page-a-2-200.jpg", size: MB, modified: 1 },
      { name: "sizes-a.json", size: MB, modified: 2 },
      { name: "cover-a.jpg", size: 5 * MB, modified: 0 },
    ];
    expect(usage(files)).toEqual({ files: 3, bytes: 3 * MB });
    expect(toEvict(files, 2)).toEqual(["page-a-2-200.jpg"]);
    expect(toEvict(files, 1)).toEqual(["page-a-2-200.jpg", "sizes-a.json"]);
    expect(toEvict(files, 0)).toEqual(["page-a-2-200.jpg", "sizes-a.json", "page-a-1-200.jpg"]);
    expect(toEvict(files, 1024)).toEqual([]);
  });

  it("finds covers of PDFs no longer known", () => {
    const files = [{ name: "cover-aa.jpg" }, { name: "cover-bb.jpg" }, { name: "page-aa-1-200.jpg" }];
    expect(staleCovers(files, new Set(["aa"]))).toEqual(["cover-bb.jpg"]);
  });
});
