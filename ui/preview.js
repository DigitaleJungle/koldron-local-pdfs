// The search screen's preview of a PDF: the info panel's details (details.js), for the PDF the app names in the context
// (`{ id, state }`, the state being `{ pdf: <key> }` as search.setEntries gave it). Its star works here; Read and Edit
// details open the Local PDF's tab (in the reader, or with the edit dialog open). For an index entry (pdfindex.js) it says first what
// that is; the app's own Open goes to its page.
import { KINDS, entryOf, indexFile, loadIndex } from "./pdfindex.js";
import { call, onContext, useTheme } from "./koldron.js";
import { knownMd5, savedHashes } from "./md5.js";
import { el, flush, load, store, update } from "./store.js";
import { details } from "./details.js";

const $ = (id) => document.getElementById(id);
let key = null;
/** The search entry shown. */
let shown = null;
/** Each star click waits for the one before, so two quick clicks read what the first saved. */
let starring = Promise.resolve();
const ready = load();

function parseKey(state) {
  try {
    return JSON.parse(state)?.pdf ?? null;
  } catch {
    return null;
  }
}

const open = (state) => call("ui.openLibrary", JSON.stringify(state)).catch(() => {});

function render() {
  const b = store.books.find((x) => x.key === key && !x.trashed);
  $("gone").hidden = !!b;
  $("details").replaceChildren(
    ...(b
      ? [
          details(b, {
            // The saved details again first: Settings may have saved since this page loaded them, and this saves them whole.
            onStar: () => {
              starring = starring
                .then(async () => {
                  await load();
                  const now = store.books.find((x) => x.key === b.key);
                  if (now) update(now.key, { starred: !now.starred });
                  await flush();
                })
                .catch((e) => call("ui.notify", `Couldn't save the favourite. ${e?.message ?? e}`).catch(() => {}))
                .then(render);
            },
            onRead: () => open({ pdf: b.key }),
            onEdit: () => open({ edit: b.key }),
          }),
        ]
      : []),
  );
  reportHeight();
}

/** What the index entry says, when it is one; nothing when its PDF was indexed again since. */
async function renderEntry() {
  const mine = shown;
  const n = entryOf(mine);
  const b = store.books.find((x) => x.key === key && !x.trashed);
  const md5 = n !== null && b && knownMd5(b, await savedHashes());
  const entry = md5 ? (await loadIndex(indexFile(md5, b.size)))?.entries[n] : null;
  if (mine !== shown) return;
  $("entry").hidden = !entry;
  if (entry) $("entry").replaceChildren(el("p", { className: "muted", textContent: `${KINDS[entry.kind]}${entry.page ? ` · Page ${entry.page}` : ""}` }), el("p", { textContent: entry.summary }));
  reportHeight();
}

/** As tall as the details (the app's preview pane scrolls). */
const reportHeight = () => call("ui.setHeight", Math.ceil($("preview").getBoundingClientRect().height) + 4).catch(() => {});
new ResizeObserver(reportHeight).observe($("preview"));

// Another of the addon's results picked: the page stays, the details change.
onContext((context) => {
  // Each keystroke in the search sends the same entry again: only another PDF redraws (and may open its file).
  if ((context?.id ?? null) !== shown) {
    shown = context?.id ?? null;
    ready.then(renderEntry, () => {});
  }
  const next = parseKey(context?.state);
  if (next === key) return;
  key = next;
  ready.then(render, () => render());
});

useTheme();
