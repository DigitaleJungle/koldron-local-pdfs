// The search screen's preview of a PDF: the info panel's details (details.js), for the PDF the app names in the context
// (`{ id, state }`, the state being `{ pdf: <key> }` as search.setEntries gave it). Its star works here; Read and Edit
// details open the Local PDF's tab (in the reader, or with the edit dialog open).
import { call, onContext, useTheme } from "./koldron.js";
import { flush, load, store, update } from "./store.js";
import { details } from "./details.js";

const $ = (id) => document.getElementById(id);
let key = null;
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

/** As tall as the details (the app's preview pane scrolls). */
const reportHeight = () => call("ui.setHeight", Math.ceil($("preview").getBoundingClientRect().height) + 4).catch(() => {});
new ResizeObserver(reportHeight).observe($("preview"));

// Another of the addon's results picked: the page stays, the details change.
onContext((context) => {
  // Each keystroke in the search sends the same entry again: only another PDF redraws (and may open its file).
  const next = parseKey(context?.state);
  if (next === key) return;
  key = next;
  ready.then(render, () => render());
});

useTheme();
