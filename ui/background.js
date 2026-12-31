// The background page: answers Kolly, which looks things up in the DM's PDFs for its chat (`addons.request`):
//   { type: "status" }                      → { pdfs }: how many there are
//   { type: "active" }                      → the PDFs selected or open in the Library tab now (lookup.js `details`)
//   { type: "find", words, only? }          → the PDFs that fit, best first (lookup.js `find`)
//   { type: "read", id, words?, pages? }    → pages of one PDF as text (lookup.js `read`)
// And its own pages: { type: "publish" } → null: the library was saved, so search gets its PDFs as they are now.
// It only reads the library's saved data: the Library tab has its own copy and saves all of it. That tab says which PDFs
// are selected or open, again and again while there are any ({ type: "setActive", keys }): nothing tells this page that the tab closed.
import { searchEntries } from "./data.js";
import { call, onRequest } from "./koldron.js";
import { details, find, library, read } from "./lookup.js";
import { fileId } from "./pagecache.js";

/** Longer than the Library tab takes to say it again (library.js `ACTIVE_MS`). */
const ACTIVE_FOR = 5000;
let active = { keys: [], at: 0 };

// Only when the list changed: every list sent makes the app rebuild its whole search index before the next search, and
// most saves (view, sort, favourites) don't change what search finds. One after the other, so the latest wins.
let lastPublished = null;
let publishing = Promise.resolve();
function publish() {
  const turn = publishing.then(async () => {
    const entries = searchEntries(await library(), fileId); // throws when the details or folders can't be read: search keeps what it has
    const text = JSON.stringify(entries);
    if (text === lastPublished) return null;
    await call("search.setEntries", entries);
    lastPublished = text;
    return null;
  });
  publishing = turn.catch(() => {}); // the asker hears it
  return turn;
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
      return { pdfs: (await library()).length };
    case "active":
      return details(Date.now() - active.at < ACTIVE_FOR ? active.keys : []);
    case "find":
      return find(String(message.words ?? ""), Array.isArray(message.only) ? message.only : null);
    case "read":
      return read(String(message.id ?? ""), message);
    default:
      throw new Error("Local PDF's doesn't know this request.");
  }
});
