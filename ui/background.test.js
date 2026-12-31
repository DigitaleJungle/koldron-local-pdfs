import { expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ handler: null, library: async () => [], sent: [] }));
vi.mock("./koldron.js", () => ({ onRequest: (handler) => (state.handler = handler), call: async (name, list) => void state.sent.push([name, list.map((e) => e.name)]) }));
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
