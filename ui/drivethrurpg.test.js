import { describe, expect, it, vi } from "vitest";

vi.mock("./koldron.js", () => ({ call: vi.fn() }));
const { call } = await import("./koldron.js");
const { KeyRefused, clean, gone, mergeLibrary, officialPath, plan, productsFrom, readyUrl, sync, testConnection } = await import("./drivethrurpg.js");

const file = (index, filename, md5 = null) => ({ index, filename, md5 });
const product = (id, name, files, publisher = "Pub") => ({ orderProductId: id, name, publisher, files });

describe("the library", () => {
  it("reads a plain list and a JSON:API page with included publishers and the newest checksum", () => {
    const plain = [{ orderProductId: 7, name: "Tomb &amp; Doom", publisher: { name: "Kobold" }, files: [{ index: 0, filename: " a.pdf ", checksums: [] }] }];
    expect(productsFrom(plain)).toEqual([product("7", "Tomb & Doom", [file(0, "a.pdf")], "Kobold")]);
    const page = {
      data: [{ id: "9", attributes: { name: "Maps", publisherId: 3, files: [{ index: 1, filename: "m.pdf", checksums: [{ checksum: "AA", checksumDate: "2020-01-01" }, { checksum: "BB", checksumDate: "2024-01-01" }] }] } }],
      included: [{ type: "publishers", id: "3", attributes: { name: "Dyson" } }],
    };
    expect(productsFrom(page)).toEqual([product("9", "Maps", [file(1, "m.pdf", "bb")], "Dyson")]);
    expect(productsFrom({ data: [{ attributes: { name: "No id" } }, { orderProductId: 1, name: "Lone" }] })).toEqual([product("1", "Lone", [], "Others")]);
  });

  it("puts changed products in their place and adds new ones", () => {
    const merged = mergeLibrary([product("1", "Old", []), product("2", "Keep", [])], [product("1", "New", []), product("3", "Added", [])]);
    expect(merged.map((p) => p.name)).toEqual(["New", "Keep", "Added"]);
  });
});

describe("where files go and what a sync does", () => {
  it("cleans names as the official app does", () => {
    expect(clean('A: "B"/C? #1.')).toBe("A_ _B__C_ _1");
    expect(clean(" .. ")).toBe("_");
    expect(officialPath(product("1", "Book?", []), file(0, "x.pdf"))).toBe("Pub/Book_/x.pdf");
  });

  it("plans PDFs only, once per path, from the checksums on disk", () => {
    const products = [
      product("1", "B", [file(0, "new.pdf", "n"), file(1, "same.pdf", "s"), file(2, "changed.pdf", "c2"), file(3, "art.zip"), file(4, "nosum.pdf"), file(5, "stamped.pdf", "v1"), file(6, "restamp.pdf", "v2")]),
      product("2", "B", [file(0, "new.pdf")]),
    ];
    // A stamped download never has the listed checksum: it counts as current while DriveThruRPG lists what it was
    // downloaded for, and is updated once DriveThruRPG lists another version.
    const disk = { "Pub/B/same.pdf": { md5: "s" }, "Pub/B/changed.pdf": { md5: "c1" }, "Pub/B/nosum.pdf": { md5: "x" }, "Pub/B/stamped.pdf": { md5: "mine", listed: "v1" }, "Pub/B/restamp.pdf": { md5: "mine", listed: "v1" } };
    const steps = plan(products, (path) => disk[path] ?? null).map((s) => [s.path, s.step]);
    expect(steps).toEqual([["Pub/B/new.pdf", "new"], ["Pub/B/same.pdf", "upToDate"], ["Pub/B/changed.pdf", "update"], ["Pub/B/nosum.pdf", "upToDate"], ["Pub/B/stamped.pdf", "upToDate"], ["Pub/B/restamp.pdf", "update"]]);
    expect(gone(["Pub/B/same.pdf", "Pub/Old/gone.pdf", "Pub/B/notes.txt"], plan(products, () => null))).toEqual(["Pub/Old/gone.pdf"]);
  });

  it("syncs: downloads what's new, skips what its remembered checksum says is current, and goes on past a refused file", async () => {
    const bytes = (value) => new TextEncoder().encode(JSON.stringify(value)).buffer;
    const library = [{ orderProductId: 1, name: "B", publisher: "Pub", files: [{ index: 0, filename: "new.pdf" }, { index: 1, filename: "same.pdf", checksums: [{ checksum: "S" }] }, { index: 2, filename: "locked.pdf" }] }];
    const state = { library: [], readAt: 0, hashes: { "Pub/B/same.pdf": { size: 5, modified: 9, md5: "s" } } };
    call.mockImplementation(async (name, ...args) => {
      if (name === "secrets.get") return "key";
      if (name === "storage.getFile") return bytes(state);
      if (name === "folders.scan") return [{ path: "Pub/B/same.pdf", size: 5, modified: 9 }];
      if (name === "folders.download") return "fresh";
      if (name === "net.fetch") {
        const url = new URL(args[0]);
        if (url.pathname.endsWith("auth_key")) return bytes({ token: "t" });
        if (url.pathname.endsWith("order_products")) return bytes(url.searchParams.get("page") === "1" ? library : []);
        if (url.searchParams.get("index") === "2") throw new Error("https://api.drivethrurpg.com/x: http status: 403");
        return bytes({ url: "https://watermark.drivethrurpg.com/file" });
      }
      return null; // storage.putFile
    });
    const report = await sync("f", "full");
    expect(report.new.map((x) => x.path)).toEqual(["Pub/B/new.pdf"]);
    expect(report.upToDate).toBe(1);
    expect(report.failed.map((x) => x.path)).toEqual(["Pub/B/locked.pdf"]);
    expect(call.mock.calls.some(([name]) => name === "folders.hash")).toBe(false);
    expect(call).toHaveBeenCalledWith("folders.download", "f", "Pub/B/new.pdf", "https://watermark.drivethrurpg.com/file");
  });

  /** A fake app for a sync: `files` on disk, `state` as saved, the API's `library`; what's put is in the result. */
  function fakeApp({ files, state, library, running = null, download = async () => "fresh" }) {
    const bytes = (value) => new TextEncoder().encode(JSON.stringify(value)).buffer;
    const saved = {};
    call.mockReset();
    call.mockImplementation(async (name, ...args) => {
      if (name === "secrets.get") return "key";
      if (name === "storage.getFile") return args[0] === "drivethrurpg.json" ? bytes(state) : running && bytes(running);
      if (name === "storage.putFile") return void (saved[args[0]] = JSON.parse(new TextDecoder().decode(args[1])));
      if (name === "folders.scan") return files;
      if (name === "folders.hash") return "edited";
      if (name === "folders.download") return download(args[1]);
      if (name === "net.fetch") {
        const url = new URL(args[0]);
        if (url.pathname.endsWith("auth_key")) return bytes({ token: "t" });
        if (url.pathname.endsWith("order_products")) return bytes(url.searchParams.get("page") === "1" ? library : []);
        return bytes({ url: "https://watermark.drivethrurpg.com/file" });
      }
      return null;
    });
    return saved;
  }
  const listed = (name, sum, index = 0) => ({ index, filename: name, checksums: [{ checksum: sum }] });

  it("keeps a file someone added notes to, and one the official app put there, until DriveThruRPG lists another version", async () => {
    const library = [{ orderProductId: 1, name: "B", publisher: "Pub", files: [listed("notes.pdf", "V1"), listed("app.pdf", "V1", 1)] }];
    // notes.pdf was downloaded by a sync for V1 and has changed since (size 6, not 5); app.pdf was never seen.
    const state = { library: [], readAt: 0, hashes: { "Pub/B/notes.pdf": { size: 5, modified: 9, md5: "stamped", listed: "v1" } } };
    const files = [{ path: "Pub/B/notes.pdf", size: 6, modified: 10 }, { path: "Pub/B/app.pdf", size: 3, modified: 1 }];
    const saved = fakeApp({ files, state, library });
    const report = await sync("f", "full");
    expect([report.upToDate, report.updated.length, report.new.length]).toEqual([2, 0, 0]);
    expect(saved["drivethrurpg.json"].hashes["Pub/B/notes.pdf"]).toMatchObject({ md5: "edited", listed: "v1" });
  });

  it("knows a file whose folder has other capitals on disk, and doesn't download it again", async () => {
    const library = [{ orderProductId: 1, name: "B", publisher: "Kobold Press", files: [listed("a.pdf", "V1")] }];
    fakeApp({ files: [{ path: "kobold press/B/a.pdf", size: 6, modified: 10 }], state: { library: [], readAt: 0, hashes: {} }, library });
    const report = await sync("f", "full");
    expect([report.upToDate, report.new.length, report.updated.length, report.gone]).toEqual([1, 0, 0, []]);
  });

  it("won't run while another sync runs, and keeps what it downloaded when the key is refused partway", async () => {
    const library = [{ orderProductId: 1, name: "B", publisher: "Pub", files: [listed("a.pdf", "A"), listed("b.pdf", "B", 1)] }];
    fakeApp({ files: [], state: { library: [], readAt: 0, hashes: {} }, library, running: { at: Date.now() } });
    await expect(sync("f", "full")).rejects.toThrow("already running");

    let downloads = 0;
    const saved = fakeApp({
      files: [],
      state: { library: [], readAt: 0, hashes: {} },
      library,
      running: { at: Date.now() - 120_000 }, // left over by a page closed mid-sync
      download: async () => {
        if (++downloads === 2) throw new KeyRefused();
        return "stamped";
      },
    });
    await expect(sync("f", "full")).rejects.toThrow("refused");
    expect(saved["drivethrurpg.json"].hashes["Pub/B/a.pdf"]).toMatchObject({ md5: "stamped", listed: "a" });
    expect(call).toHaveBeenCalledWith("storage.deleteFile", "drivethrurpg-running.json");
  });

  it("finds the download address wherever DriveThruRPG puts it, waiting while it prepares", () => {
    expect(readyUrl({ message: { status: "Preparing download" } })).toBeNull();
    expect(readyUrl({ data: { attributes: { status: "Ready", url: "https://watermark.drivethrurpg.com/x" } } })).toBe("https://watermark.drivethrurpg.com/x");
    expect(readyUrl({ url: "https://a.b/c" })).toBe("https://a.b/c");
    expect(() => readyUrl({ status: "Failed" })).toThrow("Failed");
    expect(() => readyUrl({ url: "http://insecure" })).toThrow("no download address");
  });
});

describe("Test", () => {
  const bytes = (value) => new TextEncoder().encode(JSON.stringify(value)).buffer;
  /** A fake app whose download of the prepared file does `download()`. */
  function fakeApp(library, download) {
    call.mockImplementation(async (name, ...args) => {
      if (name === "secrets.get") return "key";
      const url = new URL(args[0]);
      if (url.pathname.endsWith("auth_key")) return bytes({ token: "t" });
      if (url.pathname.endsWith("order_products")) return bytes(library);
      if (url.pathname.endsWith("prepare")) return bytes({ url: "https://files.example/x.pdf" });
      return download();
    });
  }
  const library = [{ orderProductId: 1, name: "B", files: [{ index: 0, filename: "art.zip" }, { index: 1, filename: "book.pdf" }] }];

  it("asks for the first PDF's first byte, and counts a whole file past the size limit as reached", async () => {
    fakeApp(library, async () => new ArrayBuffer(1));
    await expect(testConnection()).resolves.toBe("book.pdf");
    expect(call).toHaveBeenLastCalledWith("net.fetch", "https://files.example/x.pdf", { headers: { Range: "bytes=0-0" } });
    fakeApp(library, async () => {
      throw new Error("https://files.example/x.pdf: the response body is larger than request limit: 209715200");
    });
    await expect(testConnection()).resolves.toBe("book.pdf");
  });

  it("says what went wrong with the download, and only tries the key without a PDF", async () => {
    fakeApp(library, async () => {
      throw new Error('Local PDF\'s has no permission "net:files.example".');
    });
    await expect(testConnection()).rejects.toThrow("no permission");
    fakeApp([{ orderProductId: 1, name: "B", files: [{ index: 0, filename: "art.zip" }] }], async () => new ArrayBuffer(1));
    await expect(testConnection()).resolves.toBeNull();
  });
});
