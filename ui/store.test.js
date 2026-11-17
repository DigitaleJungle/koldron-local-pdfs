import { describe, expect, it, vi } from "vitest";

vi.mock("./koldron.js", () => ({ call: vi.fn() }));
vi.mock("./pdf.js", () => ({ deleteStored: vi.fn(), makeCovers: vi.fn(), setCacheLimit: vi.fn(), storedNames: vi.fn() }));
const { call } = await import("./koldron.js");
const { flush, load, save, store } = await import("./store.js");

describe("saving", () => {
  it("never writes over details it couldn't read, writes again once they read, and reports a failed write", async () => {
    store.onError = () => {};
    const app = { readFails: true, writeFails: false, writes: [] };
    call.mockImplementation(async (name, ...args) => {
      if (name === "storage.get") {
        if (app.readFails) throw new Error("busy");
        return { version: 2, books: {} };
      }
      if (name === "storage.set") {
        if (app.writeFails) throw new Error("disk full");
        app.writes.push(args[0]);
      }
      if (name === "folders.list") return [];
      return null;
    });

    await load();
    save();
    await expect(flush()).rejects.toThrow("couldn't be read");
    expect(app.writes).toEqual([]);

    app.readFails = false;
    await load();
    save();
    save(); // many changes, one write
    await flush();
    expect(app.writes).toHaveLength(1);

    app.writeFails = true;
    save();
    await expect(flush()).rejects.toThrow("disk full");
  });
});
