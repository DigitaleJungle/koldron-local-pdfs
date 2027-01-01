import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./koldron.js", () => ({ call: vi.fn() }));
vi.mock("./pdf.js", () => ({ openPdf: vi.fn(), renderJpeg: vi.fn(async () => new Blob(["x"])) }));
const { call } = await import("./koldron.js");
const { openPdf } = await import("./pdf.js");
const { entryOf, indexFile, indexed, joinIndex, partFile, readIndex, withIndex } = await import("./pdfindex.js");
const { makeIndex } = await import("./makeindex.js");
const { RunError } = await import("./aicontent.js");
const { textFileOf } = await import("./pdftext.js");

vi.stubGlobal("FileReader", class {
  readAsDataURL() {
    this.result = "data:;base64,eA==";
    queueMicrotask(() => this.onload());
  }
});

const book = { key: "f/a.pdf", folder: "f", path: "a.pdf", size: 10, modified: 1, name: "The Mill" };
const entry = (name, page, over = {}) => ({ name, kind: "npc", page, summary: `About ${name}`, keywords: ["eerie"], ...over });

describe("a PDF's entries", () => {
  it("reads the AI's entries, with a page only when it's one of the part's and certain", () => {
    const answer = `Here:\n${JSON.stringify({ book: ["Swamp", "swamp"], entries: [entry("Ada", 3), entry("Bo", 4), entry("Cy", 99), entry("Di", 3, { kind: "ghost", keywords: "no" }), { page: 3 }] })}\nDone.`;
    const { keywords, entries } = readIndex(answer, { from: 3, to: 5, sure: (p) => p === 3 });
    expect(keywords).toEqual(["swamp"]);
    expect(entries.map((c) => [c.name, c.kind, c.page])).toEqual([["Ada", "npc", 3], ["Bo", "npc", null], ["Cy", "npc", null], ["Di", "other", 3]]);
    expect(() => readIndex("sorry", { from: 1, to: 1, sure: () => true })).toThrow("couldn't be read");
  });

  it("keeps one entry for what two parts describe", () => {
    const joined = joinIndex({ keywords: ["a"], entries: [entry("Ada", null)] }, { keywords: ["a", "b"], entries: [entry("ADA", 9, { keywords: ["miller"] }), entry("Ada", 9, { kind: "item" })] });
    expect(joined.keywords).toEqual(["a", "b"]);
    expect(joined.entries).toMatchObject([{ name: "Ada", page: 9, keywords: ["eerie", "miller"] }, { kind: "item" }]);
  });

  it("are search entries after the PDFs, and open at their page", () => {
    const entries = [{ id: "x", name: "The Mill" }, { id: "y", name: "Sea" }];
    const all = withIndex(entries, [book, { key: "f/b.pdf" }], new Map([["f/a.pdf", { keywords: ["swamp", "horror"], entries: [entry("Ada", 3), entry("Bo", null)] }]]));
    expect(all.slice(0, 2)).toEqual([{ id: "x", name: "The Mill", keywords: "swamp horror" }, entries[1]]);
    expect(all[2]).toEqual({ id: "x-entry-0", name: "Ada", tags: ["NPC"], summary: "About Ada The Mill, p. 3", keywords: "eerie", state: '{"pdf":"f/a.pdf","page":3}' });
    expect(all[3].state).toBe('{"pdf":"f/a.pdf"}');
    expect([entryOf(all[3].id), entryOf("x")]).toEqual([1, null]);
    const many = Array.from({ length: 60_000 }, () => entry("Ada", 3));
    expect(withIndex(entries, [book, { key: "f/b.pdf" }], new Map([["f/b.pdf", { keywords: [], entries: many }]]))).toHaveLength(50_000);
  });
});

describe("making entries", () => {
  let stored, asked, answer;
  beforeEach(() => {
    [stored, asked] = [new Map(), []];
    call.mockReset().mockImplementation(async (name, a, b) => {
      if (name === "folders.hash") return "aa";
      if (name === "storage.getFile") return stored.get(a) ?? null;
      if (name === "storage.putFile") return void stored.set(a, b);
      if (name === "storage.deleteFile") return void stored.delete(a);
      if (name === "storage.listFiles") return [...stored.keys()].map((n) => ({ name: n }));
      if (name === "addons.request") return asked.push(b), answer(b);
      throw new Error(`unexpected ${name}`);
    });
  });
  const pdf = (pages) => openPdf.mockReset().mockResolvedValue({ numPages: pages.length, destroy() {}, getPage: async (i) => ({ getTextContent: async () => ({ items: [{ str: pages[i - 1] }] }) }) });
  const make = (stopped = () => false) => makeIndex(book, ["eerie"], () => {}, stopped);
  const pagesIn = ({ prompt }) => [...prompt.split("<<<")[1].matchAll(/--- Page (\d+) ---/g)].map((m) => Number(m[1]));
  const onFirstPage = (m) => ({ text: JSON.stringify({ book: ["mill"], entries: [entry(`P${pagesIn(m)[0]}`, pagesIn(m)[0])] }) });
  const kept = () => JSON.parse(new TextDecoder().decode(stored.get(indexFile("aa", 10))));

  it("goes through all the pages in parts, and after a failure on from the part that failed", async () => {
    pdf(Array(3).fill("x".repeat(30_000)));
    answer = (m) => (asked.length === 2 ? { error: { scope: "run", message: "Daily limit" } } : onFirstPage(m));
    await expect(make()).rejects.toThrow(RunError);
    expect(await indexed([book])).toEqual(new Set());
    expect(await make()).toEqual({ entries: 3, requests: 2 });
    expect(asked.map(pagesIn)).toEqual([[1], [2], [2], [3]]);
    expect(kept()).toMatchObject({ keywords: ["mill"], entries: [{ name: "P1", page: 1 }, { name: "P2" }, { name: "P3", page: 3 }] });
    expect(stored.has(partFile("aa", 10))).toBe(false);
    expect(await indexed([book])).toEqual(new Set(["f/a.pdf"]));
    expect(await make()).toEqual({ entries: 3, requests: 0 }); // a copy: not asked again
  });

  it("indexes again when asked, and keeps the old index until the new one is complete", async () => {
    pdf(["x".repeat(500)]);
    answer = onFirstPage;
    await make();
    answer = () => ({ error: { scope: "item", message: "busy" } });
    const again = () => makeIndex(book, [], () => {}, () => false, true);
    await expect(again()).rejects.toThrow("busy");
    expect(kept().entries).toMatchObject([{ name: "P1" }]);
    answer = () => ({ text: JSON.stringify({ book: [], entries: [entry("Israfel", 1)] }) });
    expect(await again()).toEqual({ entries: 1, requests: 1 });
    expect(kept().entries).toMatchObject([{ name: "Israfel" }]);
  });

  it("doesn't count a PDF as indexed when nothing was found in it", async () => {
    pdf(Array(2).fill("x".repeat(30_000)));
    answer = () => ({ text: JSON.stringify({ book: ["mill"], entries: [] }) });
    await expect(make()).rejects.toThrow("nothing in it");
    expect(await indexed([book])).toEqual(new Set());
    expect(stored.has(partFile("aa", 10))).toBe(false);
  });

  it("keeps what it paid for when stopped", async () => {
    pdf(Array(2).fill("x".repeat(30_000)));
    answer = onFirstPage;
    expect(await make(() => asked.length === 1)).toBeNull();
    expect(stored.has(partFile("aa", 10))).toBe(true);
    expect(await make()).toEqual({ entries: 2, requests: 1 });
  });

  it("has the AI read a scan to its end, watermark or not, and trusts only pages with a line of their own", async () => {
    pdf(Array(12).fill("Order 123"));
    const long = "word ".repeat(3000);
    answer = (m) => {
      if (!m.parts.length) return { text: JSON.stringify({ book: [], entries: pagesIn(m).map((p) => entry(`P${p}`, p)) }) };
      const pages = m.parts.map((p) => p.label.slice(5));
      return { text: pages.filter((p) => p !== "10").map((p) => `--- Page ${p} ---\n${long}`).join("\n") };
    };
    await make();
    const entries = kept().entries;
    expect(entries).toHaveLength(12); // page 10 has its watermark
    expect(entries.find((c) => c.name === "P3").page).toBeNull();
    expect(entries.find((c) => c.name === "P12").page).toBe(12);
  });

  it("doesn't count a scan as read when the AI left pages out", async () => {
    pdf(["", ""]);
    answer = () => ({ text: "" });
    await expect(make()).rejects.toThrow("didn't read all pages");
  });

  it("names its files so a scan can clean them up", () => {
    for (const name of [indexFile, partFile]) expect(textFileOf(name("aa", 10))).toEqual({ md5: "aa", size: 10 });
  });
});
