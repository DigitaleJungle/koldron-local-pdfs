// Each PDF's MD5, remembered while its size and modified time don't change. Kept in a file of its own: every page has
// its own copy of the library's data and saves all of it, so the background page must never save that.
import { call } from "./koldron.js";
import { fileId } from "./pagecache.js";

/** By `fileId`, which changes with the file. */
const HASHES = "lookup-md5.json";

export async function savedHashes() {
  try {
    return JSON.parse(new TextDecoder().decode(await call("storage.getFile", HASHES))) ?? {};
  } catch {
    return {}; // none yet, or damaged: computed again
  }
}

/** The PDF's MD5 as last computed (`book.hash`: by an older version, in the library's data); undefined when it never was. */
export const knownMd5 = (book, hashes) => (book.hash?.size === book.size && book.hash.modified === book.modified ? book.hash.md5 : hashes[fileId(book)]);

/** One at a time: a run works on several PDFs at once. Another page writing just then only means computing one again. */
let keeping = Promise.resolve();
function keep(id, md5) {
  keeping = keeping
    .then(async () => call("storage.putFile", HASHES, new TextEncoder().encode(JSON.stringify({ ...(await savedHashes()), [id]: md5 })).buffer))
    .catch((e) => console.error("Couldn't keep a PDF's MD5:", e));
  return keeping;
}

export async function md5Of(book) {
  const known = knownMd5(book, await savedHashes());
  if (known) return known;
  const md5 = await call("folders.hash", book.folder, book.path);
  await keep(fileId(book), md5);
  return md5;
}
