import { describe, expect, it, vi } from "vitest";

vi.mock("./koldron.js", () => ({ call: vi.fn() }));
vi.mock("./pdf.js", () => ({ deleteStored: vi.fn(), makeCovers: vi.fn(), setCacheLimit: vi.fn(), storedNames: vi.fn() }));
const { call } = await import("./koldron.js");
const { deleteStored, storedNames } = await import("./pdf.js");
const { flush, load, save, scan, store } = await import("./store.js");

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

it("sends search the list again once a scan has the MD5 of a moved PDF, which its index goes by", async () => {
  storedNames.mockResolvedValue([]);
  deleteStored.mockResolvedValue();
  const done = [];
  call.mockImplementation(async (name, ...args) => {
    if (name === "storage.get") return { version: 2, books: {} };
    if (name === "folders.list") return [{ id: "f", name: "F" }];
    if (name === "folders.scan") return [{ path: "moved.pdf", size: 5, modified: 1 }];
    if (name === "storage.listFiles") return [{ name: "index-aa-5.json" }];
    if (name === "folders.hash") return done.push("hash"), "aa";
    if (name === "storage.deleteFile") done.push("delete");
    if (name === "addons.request" && args[1].type === "publish") done.push("publish");
    return null;
  });
  await load();
  await scan();
  expect(done).not.toContain("delete");
  expect(done.lastIndexOf("publish")).toBeGreaterThan(done.indexOf("hash"));
  expect(done).toContain("hash");
});
