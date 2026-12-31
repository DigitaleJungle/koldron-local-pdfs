import { expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ handler: null }));
vi.mock("./koldron.js", () => ({ onRequest: (handler) => (state.handler = handler) }));
vi.mock("./lookup.js", () => ({ details: async (keys) => keys, find: vi.fn(), library: vi.fn(), read: vi.fn() }));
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
