// The background page: answers Kolly, which looks things up in the DM's PDFs for its chat (`addons.request`):
//   { type: "status" }                      → { pdfs, indexed }: how many there are, and how many have their index
//   { type: "active" }                      → the PDFs selected or open in the Library tab now (lookup.js `details`)
//   { type: "find", words, only? }          → the PDFs that fit, best first (lookup.js `find`)
//   { type: "read", id, words?, pages? }    → pages of one PDF as text (lookup.js `read`)
//   { type: "searchChanged" }               → null: AI search was switched on or off; while off, search doesn't get the PDFs' indexes
// And its own pages: { type: "publish" } → null: the library was saved or a PDF was indexed, so search gets both as they are now.
// It only reads the library's saved data: the Library tab has its own copy and saves all of it. That tab says which PDFs
// are selected or open, again and again while there are any ({ type: "setActive", keys }): nothing tells this page that the tab closed.
import { indexFile, indexed, loadIndex, withIndex } from "./pdfindex.js";
import { searchEntries } from "./data.js";
import { call, onRequest } from "./koldron.js";
import { details, find, library, read } from "./lookup.js";
import { knownMd5, savedHashes } from "./md5.js";
import { fileId } from "./pagecache.js";

/** Longer than the Library tab takes to say it again (library.js `ACTIVE_MS`). */
const ACTIVE_FOR = 5000;
let active = { keys: [], at: 0 };

/** The indexes read so far, by file name and when it was written: every save publishes, and most change no index. */
let lastRead = new Map();
/** The PDFs' indexes (pdfindex.js), by PDF key; none while AI search is off. They're kept then: they cost AI requests to make again. */
async function indexOf(books) {
  const [files, hashes] = await Promise.all([call("storage.listFiles"), savedHashes()]);
  const versions = new Map(files.filter((f) => f.name.startsWith("index-")).map((f) => [f.name, `${f.name} ${f.modified}`]));
  if (!versions.size || (await searchOff())) return new Map();
  const [now, kept] = [new Map(), new Map()];
  for (const book of books) {
    const md5 = knownMd5(book, hashes);
    const name = md5 && indexFile(md5, book.size);
    if (!versions.has(name)) continue;
    const version = versions.get(name);
    if (!now.has(version)) now.set(version, lastRead.get(version) ?? (await loadIndex(name)));
    if (now.get(version)) kept.set(book.key, now.get(version));
  }
  lastRead = now;
  return kept;
}

/** Whether Kolly says AI search is off. Without Kolly the index still works for normal search. */
const searchOff = () => call("addons.request", "kolly-ai", { type: "status" }).then((s) => s?.search === false, () => false);

// Only when the list changed: every list sent makes the app rebuild its whole search index before the next search, and
// most saves (view, sort, favourites) don't change what search finds. One after the other, so the latest wins.
let lastPublished = null;
let publishing = Promise.resolve();
function publish() {
  const turn = publishing.then(async () => {
    const books = await library();
    const entries = withIndex(searchEntries(books, fileId), books, await indexOf(books)); // throws when the details or folders can't be read: search keeps what it has
    const text = JSON.stringify(entries);
    if (text === lastPublished) return null;
    await call("search.setEntries", entries);
    lastPublished = text;
    return null;
  });
  publishing = turn.catch(() => {}); // the asker hears it
  return turn;
}

async function counts() {
  const books = await library();
  return { pdfs: books.length, indexed: (await indexed(books)).size };
}

onRequest(async (message, from) => {
  if (from === "local-pdfs" && message?.type === "setActive") {
    active = { keys: message.keys, at: Date.now() };
    return null;
  }
  if (from === "local-pdfs" && message?.type === "publish") return publish();
  if (from !== "kolly-ai") throw new Error(`Local PDF's doesn't answer the addon "${from}".`);
  switch (message?.type) {
    case "status":
      return counts();
    case "active":
      return details(Date.now() - active.at < ACTIVE_FOR ? active.keys : []);
    case "find":
      return find(String(message.words ?? ""), Array.isArray(message.only) ? message.only : null);
    case "searchChanged":
      return publish();
    case "read":
      return read(String(message.id ?? ""), message);
    default:
      throw new Error("Local PDF's doesn't know this request.");
  }
});
