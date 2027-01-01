import { expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ files: [], search: true, handler: null, library: async () => [], sent: [], read: [] }));
vi.mock("./koldron.js", () => ({ onRequest: (handler) => (state.handler = handler), call: async (name, a) => {
    if (name === "storage.listFiles") return state.files;
    if (name === "storage.getFile" && a.startsWith("index-")) return state.read.push(a), new TextEncoder().encode(JSON.stringify({ keywords: [], entries: [{ name: "Ada", kind: "npc", page: 1, summary: "", keywords: [] }] }));
    if (name === "storage.getFile") return null;
    if (name === "addons.request") return { search: state.search };
    state.sent.push([name, a.map((e) => e.name)]);
  },
}));
vi.mock("./lookup.js", () => ({ details: async (keys) => keys, find: vi.fn(), library: () => state.library(), read: vi.fn() }));
await import("./background.js");

it("tells Kolly what's selected only while the Library tab keeps saying so, and lets only that tab say it", async () => {
  vi.useFakeTimers();
  const active = () => state.handler({ type: "active" }, "kolly-ai");
  expect(await active()).toEqual([]);
  await state.handler({ type: "setActive", keys: ["f/mill.pdf"] }, "local-pdfs");
  vi.advanceTimersByTime(4000);
  expect(await active()).toEqual(["f/mill.pdf"]);
  vi.advanceTimersByTime(1000);
  expect(await active()).toEqual([]);
  await expect(state.handler({ type: "setActive", keys: ["f/sea.pdf"] }, "kolly-ai")).rejects.toThrow("doesn't know");
  await expect(state.handler({ type: "active" }, "someone-else")).rejects.toThrow("doesn't answer");
  vi.useRealTimers();
});

it("hands search the saved PDFs when they changed, and leaves it alone when they can't be read", async () => {
  const publish = () => state.handler({ type: "publish" }, "local-pdfs");
  const book = { key: "f/a.pdf", folder: "f", path: "a.pdf", size: 1, name: "Mill", tags: [], short: "", description: "" };
  state.library = async () => {
    throw new Error("busy");
  };
  await expect(publish()).rejects.toThrow("busy");
  expect(state.sent).toEqual([]);
  state.library = async () => [book];
  await Promise.all([publish(), publish()]);
  expect(state.sent).toEqual([["search.setEntries", ["Mill"]]]);
  state.library = async () => [{ ...book, name: "Sea" }];
  await publish();
  expect(state.sent).toHaveLength(2);
  await expect(state.handler({ type: "publish" }, "kolly-ai")).rejects.toThrow("doesn't know");
});

it("sends the index along, reads it once, and leaves it out, but keeps it, while Kolly says AI search is off", async () => {
  const publish = () => state.handler({ type: "publish" }, "local-pdfs");
  const changed = () => state.handler({ type: "searchChanged" }, "kolly-ai");
  const book = { key: "f/a.pdf", folder: "f", path: "a.pdf", size: 1, modified: 2, name: "Mill", tags: [], short: "", description: "", hash: { md5: "aa", size: 1, modified: 2 } };
  state.library = async () => [book];
  state.files = [{ name: "index-aa-1.json", modified: 1 }, { name: "text-aa-1.json", modified: 1 }];
  await publish();
  expect(state.sent.at(-1)).toEqual(["search.setEntries", ["Mill", "Ada"]]);
  expect(await state.handler({ type: "status" }, "kolly-ai")).toEqual({ pdfs: 1, indexed: 1 });
  await publish();
  await changed();
  expect(state.read).toHaveLength(1);
  expect(state.files).toHaveLength(2);
  state.search = false;
  await changed();
  expect(state.sent.at(-1)[1]).toEqual(["Mill"]);
  expect(state.files).toHaveLength(2);
  state.search = true;
  await changed();
  expect(state.sent.at(-1)[1]).toEqual(["Mill", "Ada"]);
  expect(state.read).toHaveLength(1);
});
