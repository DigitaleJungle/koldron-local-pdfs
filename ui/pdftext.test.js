import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./koldron.js", () => ({ call: vi.fn() }));
vi.mock("./pdf.js", () => ({ deleteStored: vi.fn(async () => {}), makeCovers: vi.fn(), setCacheLimit: vi.fn(), storedNames: vi.fn(async () => new Set()), openPdf: vi.fn(), renderJpeg: vi.fn(async () => new Blob(["x"])) }));
const { call } = await import("./koldron.js");
const { deleteStored, openPdf } = await import("./pdf.js");
const { splitPages, splitTextAnswer, textFile, textFileOf } = await import("./pdftext.js");
const { RunError, prepare } = await import("./aicontent.js");
const { flush, load, scan, store } = await import("./store.js");

vi.stubGlobal("FileReader", class {
  readAsDataURL() {
    this.result = "data:;base64,eA==";
    queueMicrotask(() => this.onload());
  }
});

/** A fake app: its files on disk (`path → { size, modified, md5 }`), stored files, and the AI's answers. */
let app;
beforeEach(() => {
  app = { disk: {}, stored: new Map(), asked: [], hashed: [], answer: null, scanFails: false, listFails: false };
  store.onError = () => {};
  call.mockReset().mockImplementation(async (name, a, b, c, d) => {
    if (name === "folders.list") {
      if (app.listFails) throw new Error("busy");
      return [{ id: "f", name: "F" }];
    }
    if (name === "folders.scan") {
      if (app.scanFails) throw new Error("unplugged");
      return Object.entries(app.disk).map(([path, { size, modified }]) => ({ path, size, modified }));
    }
    if (name === "folders.read") return new ArrayBuffer(d);
    if (name === "folders.hash") return app.hashed.push(b), app.disk[b].md5;
    if (name === "storage.get") return app.saved ?? null;
    if (name === "storage.set") app.saved = structuredClone(a);
    if (name === "storage.getFile") return app.stored.get(a) ?? null;
    if (name === "storage.putFile") app.stored.set(a, b);
    if (name === "storage.deleteFile") app.stored.delete(a);
    if (name === "storage.listFiles") return [...app.stored.keys()].map((n) => ({ name: n }));
    if (name === "addons.request" && b.type === "ask") {
      app.parts = b.parts;
      const [, from, to] = /pages (\d+) to (\d+)/.exec(b.prompt).map(Number);
      app.asked.push([from, to]);
      return app.answer(from, to);
    }
    return null;
  });
});

const pdf = (pages) => openPdf.mockReset().mockResolvedValue({ numPages: pages.length, destroy() {}, getPage: async (i) => ({ getTextContent: async () => ({ items: [{ str: pages[i - 1] }] }) }) });
const pagesText = (from, to, text = (n) => `text of page ${n} `.repeat(10)) => ({ text: Array.from({ length: to - from + 1 }, (_, i) => `--- Page ${from + i} ---\n${text(from + i)}`).join("\n") });
const step = (name, hybrid = false) => prepare(name, store.books[0], () => {}, () => false, hybrid);
const texts = () => [...app.stored.keys()].filter((n) => n.startsWith("text-"));

describe("splitting the AI's answer into pages", () => {
  it("follows the page lines, with a page left out empty", () => {
    expect(splitPages("--- Page 11 ---\na\n--- Page 13 ---\nc\nd", 11, 13)).toEqual(["a", "", "c\nd"]);
    expect(splitPages("Intro\n**--- Page 1 ---**\na", 1, 1)).toEqual(["Intro\na"]);
  });
  it("takes printed page numbers in order, and keeps everything without usable lines", () => {
    expect(splitPages("--- Page 5 ---\na\n--- Page 6 ---\nb", 11, 12)).toEqual(["a", "b"]);
    expect(splitPages("just text\nPage 11", 11, 12)).toEqual(["just text\nPage 11", ""]);
    expect(splitPages("--- Page 90 ---\na", 11, 12)).toEqual(["--- Page 90 ---\na", ""]);
  });
  it("splits an answer from the text after it, leaving out a page that was cut off", () => {
    const text = '["Maps"]\n--- Page 1 ---\na\n--- Page 2 ---\nb';
    expect(splitTextAnswer(`${text}\n--- End ---`, 2)).toEqual({ answer: '["Maps"]\n', pages: ["a", "b"] });
    expect(splitTextAnswer(text, 3)).toEqual({ answer: '["Maps"]\n', pages: ["a"] });
    expect(splitTextAnswer('["Maps"]', 3)).toEqual({ answer: '["Maps"]', pages: [] });
    expect(splitTextAnswer('["Maps"]\n--- Page 1 ---\na', 3).pages).toEqual([]);
  });
  it("names its files so they can be recognised", () => {
    expect(textFileOf(textFile("ab12", 34))).toEqual({ md5: "ab12", size: 34 });
    expect(textFileOf("reading.json")).toBeNull();
  });
});

describe("keeping a PDF's text", () => {
  beforeEach(async () => {
    app.disk = { "a.pdf": { size: 10, modified: 1, md5: "aa" } };
    await load();
    await scan();
  });

  it("reads the text layer once", async () => {
    pdf(["word ".repeat(50), "more ".repeat(50)]);
    const first = await step("text");
    expect(first.note).toContain("more");
    expect(await step("text")).toEqual(first);
    expect(openPdf).toHaveBeenCalledTimes(1);
    expect(app.hashed).toEqual(["a.pdf"]);
  });

  it("goes on after the last batch kept, and then uses that text without asking or opening again", async () => {
    pdf(Array(25).fill(""));
    app.answer = (from, to) => (from > 10 ? { error: { scope: "run", message: "Daily limit" } } : pagesText(from, to));
    await expect(step("pages", true)).rejects.toThrow(RunError);
    await expect(step("text", true)).rejects.toThrow("too little text"); // a half-read scan isn't enough
    app.asked = [];
    app.answer = pagesText;
    const { note } = await step("pages", true);
    expect(app.asked).toEqual([[11, 20], [21, 25]]);
    expect(note).toContain("text of page 1 ");
    expect(note).toContain("text of page 25 ");
    openPdf.mockClear();
    expect((await step("text", true)).note).toBe(note);
    expect(openPdf).not.toHaveBeenCalled();
  });

  it("labels each page's image, and notes which pages' numbers are certain", async () => {
    pdf(Array(12).fill(""));
    app.answer = (from, to) => (from === 1 ? { text: pagesText(1, 9).text } : pagesText(from, to)); // page 10 has no line
    await step("pages", true);
    expect(app.parts.map((p) => p.label)).toEqual(["Page 11", "Page 12"]);
    const kept = JSON.parse(new TextDecoder().decode(app.stored.get(texts()[0])));
    expect(kept.sure).toEqual([...Array(10).fill(false), true, true]);
  });

  it("computes an MD5 without saving the library's data", async () => {
    await flush();
    call.mockClear();
    pdf(["word ".repeat(50)]);
    await step("text");
    await flush();
    expect(app.hashed).toEqual(["a.pdf"]);
    expect(call.mock.calls.some(([name]) => name === "storage.set")).toBe(false);
  });

  it("asks for the text along with a scanned PDF's file, once, and Text only then uses it", async () => {
    pdf(Array(30).fill(""));
    const { textPages, keep } = await step("pdf", true);
    expect(textPages).toBe(20);
    expect(await keep(`["Maps"]\n${pagesText(1, 20).text}\n--- End ---`)).toBe('["Maps"]\n');
    const { note } = await step("text");
    expect(note).toContain("(first part only)");
    expect(note).toContain("text of page 20 ");
    expect((await step("pdf", true)).textPages).toBeUndefined();
  });

  it("doesn't ask for the text of a PDF that has it, or that can't be opened", async () => {
    pdf(["word ".repeat(50)]);
    expect((await step("pdf")).textPages).toBeUndefined();
    app.stored.clear();
    openPdf.mockReset().mockRejectedValue(new Error("damaged"));
    const content = await step("pdf");
    expect(content.parts).toHaveLength(1);
    expect(content.textPages).toBeUndefined();
  });

  it("stops once there's as much as a prompt takes", async () => {
    pdf(Array(40).fill(""));
    app.answer = (from, to) => pagesText(from, to, () => "x".repeat(11_000));
    await step("pages", true);
    expect(app.asked).toEqual([[1, 10]]);
  });

  it("keeps a blank last page, so the PDF counts as read", async () => {
    pdf(Array(11).fill(""));
    app.answer = (from, to) => pagesText(from, to, (n) => (n === 11 ? "" : `text of page ${n} `.repeat(10)));
    const { note } = await step("pages", true);
    expect(app.asked).toEqual([[1, 10], [11, 11]]);
    app.asked = [];
    expect((await step("pages", true)).note).toBe(note);
    expect((await step("text")).note).toBe(note);
    expect(app.asked).toEqual([]);
  });

  it("doesn't keep an empty answer", async () => {
    pdf(["", ""]);
    app.answer = () => ({ text: "" });
    await expect(step("pages", true)).rejects.toThrow("no text");
    expect(texts()).toEqual([]);
  });

  it("doesn't give a changed PDF its old text", async () => {
    pdf(["old ".repeat(50)]);
    await step("text");
    app.disk["a.pdf"] = { size: 11, modified: 2, md5: "bb" };
    await scan();
    expect(texts()).toEqual([]);
    pdf(["new ".repeat(50)]);
    expect((await step("text")).note).toContain("new");
  });
});

describe("cleaning up on a scan", () => {
  const kept = textFile("aa", 10);
  beforeEach(async () => {
    app.disk = { "a.pdf": { size: 10, modified: 1, md5: "aa" } };
    await load();
    await scan();
    app.stored.set(kept, new ArrayBuffer(0));
  });

  it("keeps the text of a PDF that's here, moved, or in a folder that can't be read", async () => {
    await scan();
    expect(texts()).toEqual([kept]);
    app.disk = { "sub/b.pdf": { size: 10, modified: 1, md5: "aa" } };
    await scan();
    expect(texts()).toEqual([kept]);
    app.scanFails = true;
    await scan();
    expect(texts()).toEqual([kept]);
  });

  it("removes it once the PDF is gone, though not when the folders couldn't be listed", async () => {
    app.disk = { "other.pdf": { size: 10, modified: 1, md5: "cc" } };
    app.listFails = true;
    store.folders = [];
    await load();
    call.mockClear();
    deleteStored.mockClear();
    await scan();
    expect(texts()).toEqual([kept]);
    expect(deleteStored).not.toHaveBeenCalled(); // the covers
    app.listFails = false;
    await load();
    await scan();
    expect(texts()).toEqual([]);
  });
});
