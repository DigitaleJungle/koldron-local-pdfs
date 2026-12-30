// The background page: answers Kolly, which looks things up in the DM's PDFs for its chat (`addons.request`):
//   { type: "status" }                      → { pdfs }: how many there are
//   { type: "find", words }                 → the PDFs that fit, best first (lookup.js `find`)
//   { type: "read", id, words?, pages? }    → pages of one PDF as text (lookup.js `read`)
// It only reads the library's saved data: the Library tab has its own copy and saves all of it.
import { onRequest } from "./koldron.js";
import { find, library, read } from "./lookup.js";

onRequest(async (message, from) => {
  if (from !== "kolly-ai") throw new Error(`Local PDF's doesn't answer the addon "${from}".`);
  switch (message?.type) {
    case "status":
      return { pdfs: (await library()).length };
    case "find":
      return find(String(message.words ?? ""));
    case "read":
      return read(String(message.id ?? ""), message);
    default:
      throw new Error("Local PDF's doesn't know this request.");
  }
});
