import { beforeEach, expect, it, vi } from "vitest";

vi.mock("./koldron.js", () => ({ call: vi.fn() }));
vi.mock("./pdf.js", () => ({ openPdf: vi.fn() }));
const { call } = await import("./koldron.js");
const { openPdf } = await import("./pdf.js");
const { details, find, library, read } = await import("./lookup.js");
const { fileId } = await import("./pagecache.js");

const book = (name, over = {}) => ({ name, added: 1, tags: [], short: "", description: "", starred: false, trashed: false, size: 10, modified: 5, ...over });
let books, stored, calls;
beforeEach(() => {
  [stored, calls] = [new Map(), []];
  books = {
    "f/mill.pdf": book("The Haunted Mill", { tags: ["undead"], hash: { md5: "aa", size: 10, modified: 5 } }),
    "f/sea.pdf": book("Sea Tales", { hash: { md5: "bb", size: 10, modified: 5 } }),
    "f/old.pdf": book("Mill of old", { trashed: true }),
  };
  call.mockReset().mockImplementation(async (name, a, b) => {
    calls.push(name);
    if (name === "storage.get") return { version: 2, books };
    if (name === "folders.list") return [{ id: "f", name: "F" }];
    if (name === "storage.listFiles") return [...stored.keys()].map((n) => ({ name: n }));
    if (name === "storage.getFile") return stored.get(a) ?? null;
    if (name === "storage.putFile") return void stored.set(a, b);
    if (name === "folders.hash") return "cc";
    throw new Error(`unexpected ${name}`);
  });
});
const keep = (md5, kept) => stored.set(`text-${md5}-10.json`, new TextEncoder().encode(JSON.stringify(kept)).buffer);
const keptOf = (md5) => JSON.parse(new TextDecoder().decode(stored.get(`text-${md5}-10.json`)));
const entries = (md5, list) => stored.set(`index-${md5}-10.json`, new TextEncoder().encode(JSON.stringify({ keywords: ["coast"], entries: list })).buffer);
const pdf = (pages) => openPdf.mockReset().mockResolvedValue({ numPages: pages.length, destroy() {}, getPage: async (i) => ({ getTextContent: async () => ({ items: [{ str: pages[i - 1] }] }) }) });
const idOf = async (name) => fileId((await library()).find((b) => b.name === name));

it("finds PDFs by their details, and by their pages once those are kept; never the trash", async () => {
  expect((await find("a mill")).map((b) => [b.name, b.textRead])).toEqual([["The Haunted Mill", false]]);
  keep("bb", { total: 2, layer: ["Calm water", "A ghost ship drifts by the mill"], ai: [] });
  const found = await find("mill ghosts ghost");
  expect(found.map((b) => b.name)).toEqual(["Sea Tales", "The Haunted Mill"]);
  expect(found[0].entries).toEqual([]);
  expect(found[0].pages).toEqual([{ page: 2, excerpt: "A ghost ship drifts by the mill", state: '{"pdf":"f/sea.pdf","page":2}' }]);
  expect(found[0].state).toBe('{"pdf":"f/sea.pdf"}');
  expect(await find("of a")).toEqual([]);
});

it("gives the details of some PDFs, and searches only in those asked for", async () => {
  const [mill] = await details(["f/mill.pdf", "f/old.pdf", "f/gone.pdf"]);
  expect(mill).toEqual({ id: await idOf("The Haunted Mill"), name: "The Haunted Mill", tags: ["undead"], summary: "", state: '{"pdf":"f/mill.pdf"}' });
  expect(await details([])).toEqual([]);
  expect((await find("mill tales")).length).toBe(2);
  expect((await find("mill tales", [mill.id])).map((b) => b.name)).toEqual(["The Haunted Mill"]);
  expect(await find("mill tales", [])).toEqual([]);
});

it("reads the pages that fit, keeps the text, and leaves what the AI read and the library's data alone", async () => {
  keep("aa", { total: 0, layer: [], ai: ["read by the AI"] });
  pdf(["Cover", "The miller", "A specter in the cellar", ""]);
  const id = await idOf("The Haunted Mill");
  expect(await read(id, { words: "specter" })).toEqual({ name: "The Haunted Mill", summary: "", entries: [], state: '{"pdf":"f/mill.pdf"}', total: 4, pages: [{ page: 3, text: "A specter in the cellar", state: '{"pdf":"f/mill.pdf","page":3}' }], scanned: false });
  expect((await read(id, { pages: [2, 9] })).pages).toMatchObject([{ page: 2, text: "The miller" }]);
  expect((await read(id, {})).pages.map((p) => p.page)).toEqual([1, 2, 3]);
  expect(openPdf).toHaveBeenCalledTimes(1);
  expect(keptOf("aa").ai).toEqual(["read by the AI"]);
  expect(calls).not.toContain("storage.set");
});

it("finds a PDF by its pages after reading it, also when the library never computed its MD5", async () => {
  delete books["f/sea.pdf"].hash;
  pdf(["A kraken rises"]);
  await read(await idOf("Sea Tales"), {});
  expect((await find("kraken")).map((b) => b.name)).toEqual(["Sea Tales"]);
  await read(await idOf("Sea Tales"), {});
  expect(calls.filter((c) => c === "folders.hash")).toHaveLength(1);
});

it("finds a PDF by its entries' names and keywords, and gives the entries of the pages it reads", async () => {
  entries("bb", [
    { name: "Reef", kind: "location", page: 1, summary: "Sharp rocks.", keywords: ["hazard"] },
    { name: "Captain Vane", kind: "npc", page: 2, summary: "A drowned captain.", keywords: ["eerie", "ghost"] },
  ]);
  const vane = { id: 1, name: "Captain Vane", kind: "NPC", page: 2, summary: "A drowned captain.", state: '{"pdf":"f/sea.pdf","page":2}' };
  expect((await find("eerie villain"))[0]).toMatchObject({ name: "Sea Tales", entries: [vane] });
  expect((await find("coast"))[0]).toMatchObject({ name: "Sea Tales", entries: [] });
  pdf(["Rocks", "Vane"]);
  expect((await read(await idOf("Sea Tales"), { pages: [2] })).entries).toEqual([vane]);
});

it("says when a PDF has no text", async () => {
  pdf(["", ""]);
  expect(await read(await idOf("Sea Tales"), {})).toMatchObject({ pages: [], scanned: true });
  await expect(read("nope", {})).rejects.toThrow("no such PDF");
});

it("reads what the AI read of a scan, not the watermark on its pages", async () => {
  keep("bb", { total: 2, layer: ["Order 123", "Order 123"], ai: ["A kraken rises from the deep", ""] });
  expect((await read(await idOf("Sea Tales"), { pages: [1, 2] })).pages.map((p) => p.text)).toEqual(["A kraken rises from the deep", "Order 123"]);
  expect((await find("kraken"))[0].pages).toMatchObject([{ page: 1 }]);
});
