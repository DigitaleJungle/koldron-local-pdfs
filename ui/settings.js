// Settings → Library: the folders behind the Local PDF's tab (add, remove, scan), the trash, backups and the reader's
// page cache, as Masters Companion's Settings → Local PDF's (and the Local PDF's pages part of its Cache section).
// The tab loads again when Settings closes, so it shows the changes. Adding or removing a folder and the size limit
// wait for the Settings dialog's Save; a folder added is scanned by the tab after that. Scan, the trash, backups and
// Clear pages are actions, done at once.
import { call, onSettings, setUnsaved, useTheme } from "./koldron.js";
import { ICONS, addFolder, el, withControlsOff, exportBackup, flush, icon, importBackup, load, plural, planBackup, readBackup, readFolders, removeFolder, save, scan, setTrashed, store, unit } from "./store.js";
import { baseName } from "./data.js";
import { clearCache, setCacheLimit, trim } from "./pdf.js";
import { DEFAULT_LIMIT_MB, LIMITS_MB } from "./pagecache.js";
import { METHODS, METHOD_NAMES, promptProblem, taggingOf } from "./ai.js";
import { tagInput } from "./taginput.js";
import { compareNames } from "./filters.js";

const $ = (id) => document.getElementById(id);
const count = new Intl.NumberFormat();
let removing = null; // the folder whose ✕ asks to confirm
let pendingImport = null;
// Not saved yet: folders added (the app already lets the addon read them; Cancel takes that back), folders to
// remove, and the page cache's size limit.
let added = [];
const removed = new Set();
let limitDraft = null;
/** Show Continue reading on the start screen: null while unchanged. */
let startDraft = null;
/** Kolly AI's tagging settings and prompts: null while unchanged. */
let taggingDraft = null;
const hasChanges = () => added.length > 0 || removed.size > 0 || limitDraft !== null || startDraft !== null || taggingDraft !== null;

function changed() {
  setUnsaved(hasChanges());
  render();
}

onSettings(async (action) => {
  if (action === "discard") {
    for (const f of added) await call("folders.remove", f.id).catch(() => {}); // only a folder it may still read
    if (added.length) await load(); // the tab hides again when these were the only folders
  } else {
    await load(); // the latest saved details: another panel may have saved since this one opened
    for (const id of removed) await removeFolder(id);
    if (added.length) store.data.scanPending = true; // the tab scans the new folders when it next loads
    if (startDraft !== null) store.data.startScreen = startDraft;
    if (taggingDraft !== null) store.data.tagging = taggingDraft;
    if (limitDraft !== null) {
      store.data.pageCacheMb = limitDraft;
      setCacheLimit(limitDraft);
    }
    save();
    await flush();
    if (limitDraft !== null) await cacheAction(trim); // lowering it removes the pages used longest ago; Off, all
  }
  added = [];
  removed.clear();
  limitDraft = null;
  startDraft = null;
  taggingDraft = null;
  resetPrompt();
  changed();
});

function showError(id, e) {
  $(id).textContent = e ? String(e.message ?? e) : "";
  $(id).hidden = !e;
}
store.onError = (e) => showError("error", e);
store.onProgress = () => renderFolders();

/** Runs an action with the buttons off, showing its error. */
const busy = (action, errorId = "error") => withControlsOff(action, (e) => showError(errorId, e), "button, select").finally(render);

/** An action that saves, on the latest saved details: the Integrations panel (a sync's scan) saves them whole too. */
const fresh = (action, errorId) =>
  busy(async () => {
    await load();
    store.folders = store.folders.filter((f) => !added.some((a) => a.id === f.id)); // listed apart until Save
    await action();
  }, errorId);

function render() {
  $("start-reading").checked = startDraft ?? store.data.startScreen !== false;
  renderFolders();
  renderTrash();
  renderImport();
  renderTagging();
}

// --- Kolly AI (shown when the Kolly addon answers) ------------------------------------------------------------------

const tagging = () => taggingDraft ?? taggingOf(store.data);
function setTagging(changes) {
  const next = taggingOf({ tagging: { ...tagging(), ...changes } });
  taggingDraft = JSON.stringify(next) === JSON.stringify(taggingOf(store.data)) ? null : next;
  changed();
}

const METHOD_HELP = {
  filename: "Sends only the file name.",
  text: "Sends the PDF's text, up to about 100,000 characters. Scanned PDFs work only once Full PDF or Hybrid has kept their text.",
  pdf: "Sends the PDF file, up to 30 MB. Reads scanned PDFs, and keeps the text of their first 20 pages.",
  hybrid: "Sends the PDF's text. For a scanned PDF, sends the file, or images of its pages if that fails, and keeps the text.",
};
/** Speed and cost, on a line under the method's text. */
const METHOD_COST = {
  filename: "Fastest · Lowest cost",
  text: "Fast · Low cost",
  pdf: "Slow · High cost",
  hybrid: "Fast for PDFs with text · Slowest for scanned PDFs",
};
$("ai-method").replaceChildren(...METHODS.map((m) => el("option", { value: m, textContent: METHOD_NAMES[m] })));
$("ai-method").onchange = (e) => setTagging({ method: e.target.value });
// Out of range goes back to what it was.
$("skip-with-tags").onchange = (e) => setTagging({ skipWithTags: (e.target.checkValidity() && e.target.valueAsNumber) || tagging().skipWithTags });
$("max-tags").onchange = (e) => setTagging({ maxTags: (e.target.checkValidity() && e.target.valueAsNumber) || tagging().maxTags });

const vocabularyField = tagInput({ id: "prompt-vocabulary", suggestions: [], placeholder: "Preferred tags", chipsBelow: true });
$("prompt-vocabulary-slot").replaceWith(vocabularyField.element);
$("prompt-vocabulary-chips").replaceWith(vocabularyField.chips);
/** The prompt being edited (its index), or -1 for a new one. */
let editingPrompt = -1;

function resetPrompt() {
  editingPrompt = -1;
  $("prompt-dialog").close();
  $("prompt-name").value = $("prompt-text").value = "";
  vocabularyField.reset([], tagsInUse());
  $("prompt-vocabulary-only").checked = false;
  showError("prompt-error", null);
}
const tagsInUse = () => [...new Set(store.books.flatMap((b) => b.tags))].sort(compareNames);

function renderTagging() {
  const t = tagging();
  $("ai-method").value = t.method;
  $("ai-method-help").textContent = `${METHOD_HELP[t.method]}\n${METHOD_COST[t.method]}`;
  $("skip-with-tags").value = String(t.skipWithTags);
  $("max-tags").value = String(t.maxTags);
  $("prompts").hidden = !t.prompts.length;
  $("no-prompts").hidden = t.prompts.length > 0;
  $("prompts").replaceChildren(
    ...t.prompts.map((p, i) => {
      const edit = el("button", { type: "button", id: `prompt-edit-${i}`, className: "btn btn-small", textContent: "Edit" });
      edit.setAttribute("aria-label", `Edit ${p.name}`);
      edit.onclick = () => openPrompt(i);
      const remove = el("button", { type: "button", className: "btn btn-small", textContent: "Delete" });
      remove.setAttribute("aria-label", `Delete ${p.name}`);
      remove.onclick = () => {
        setTagging({ prompts: t.prompts.filter((_, j) => j !== i) });
      };
      const vocabulary = p.vocabulary.length ? ` · Vocabulary: ${plural(p.vocabulary.length, "tag")}` : "";
      return el("li", { className: "settings-folder" }, el("span", { className: "grow", textContent: `${p.name}: ${p.text}${vocabulary}` }), edit, remove);
    }),
  );
}

$("prompt-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const prompts = [...tagging().prompts];
  const prompt = { name: $("prompt-name").value.trim(), text: $("prompt-text").value.trim(), vocabulary: [...vocabularyField.tags], vocabularyOnly: $("prompt-vocabulary-only").checked };
  const problem = promptProblem(prompts, prompt, editingPrompt);
  if (problem) return showError("prompt-error", problem);
  const edited = editingPrompt;
  if (edited >= 0) prompts[edited] = prompt;
  else prompts.push(prompt);
  resetPrompt();
  setTagging({ prompts });
  if (edited >= 0) $(`prompt-edit-${edited}`)?.focus(); // the list was drawn again: its Edit button is a new one
});

/** Opens the prompt dialog: for the prompt at `i`, or a new one when it's -1. */
function openPrompt(i) {
  resetPrompt();
  const p = tagging().prompts[i];
  if (p) {
    editingPrompt = i;
    $("prompt-name").value = p.name;
    $("prompt-text").value = p.text;
    vocabularyField.reset(p.vocabulary, tagsInUse());
    $("prompt-vocabulary-only").checked = p.vocabularyOnly;
  }
  $("prompt-title").textContent = p ? "Edit prompt" : "Add prompt";
  $("prompt-dialog").showModal();
  $("prompt-name").focus();
}
$("prompt-add").onclick = () => openPrompt(-1);
$("prompt-cancel").onclick = () => resetPrompt();
$("prompt-dialog").addEventListener("close", () => resetPrompt()); // Escape too

function renderFolders() {
  const live = store.books.filter((b) => !b.trashed);
  const shown = [...store.folders.filter((f) => !removed.has(f.id)), ...added];
  $("folders").replaceChildren(
    ...shown.map((f) => {
      const isNew = added.includes(f);
      if (removing === f.id) {
        const keep = el("button", { type: "button", className: "btn btn-small", textContent: "Keep" });
        keep.onclick = () => ((removing = null), render());
        const remove = el("button", { type: "button", className: "btn btn-small btn-danger", textContent: "Remove" });
        remove.onclick = () =>
          busy(async () => {
            removing = null;
            if (isNew) {
              added = added.filter((x) => x !== f);
              await call("folders.remove", f.id); // never saved: it simply wasn't added
            } else removed.add(f.id);
            changed();
          });
        queueMicrotask(() => keep.focus());
        return el("li", { className: "confirm" }, el("p", { textContent: `Remove ${f.name}? Its files stay.` }), el("div", { className: "row" }, keep, remove));
      }
      const unreadable = store.scans.get(f.id) instanceof Error;
      const n = isNew
        ? el("span", { className: "muted", textContent: "Scanned after Save" })
        : unreadable
          ? el("span", { className: "error", textContent: "Can't read" })
          : el("span", { className: "muted", textContent: count.format(live.filter((b) => b.folder === f.id).length) });
      const x = el("button", { type: "button", className: "btn btn-icon" }, icon(ICONS.x));
      x.setAttribute("aria-label", `Remove ${f.name} from the library`);
      x.disabled = !!store.scanning;
      x.onclick = () => ((removing = f.id), render());
      return el("li", { className: "settings-folder" }, icon(ICONS.folder), el("span", { className: "grow", textContent: f.name }), n, x);
    }),
  );
  const any = shown.length > 0;
  $("folders").hidden = !any;
  $("no-folders").hidden = any;
  $("scan").hidden = !any;
  $("add-folder").disabled = !!store.scanning;
  $("scan").disabled = !!store.scanning || hasChanges(); // scanning waits for Save
  const s = store.scanning;
  $("found").textContent = s ? (s.total === null ? "Scanning…" : `Making covers ${count.format(s.done)} of ${count.format(s.total)}…`) : any ? `${plural(store.books.length, "PDF")} found` : "";
}

function renderTrash() {
  const trashed = store.books.filter((b) => b.trashed);
  $("trash-title").textContent = `Trash (${count.format(trashed.length)})`;
  $("trash-empty").hidden = trashed.length > 0;
  $("trash").hidden = $("trash-foot").hidden = trashed.length === 0;
  $("trash").replaceChildren(
    ...trashed.map((b) => {
      const restore = el("button", { type: "button", className: "btn btn-small", textContent: "Restore" });
      restore.setAttribute("aria-label", `Restore ${b.name}`);
      restore.onclick = () => fresh(() => setTrashed([b.key], false));
      return el("li", { className: "settings-folder" }, el("span", { className: "grow", textContent: b.name }), restore);
    }),
  );
}
$("restore-all").onclick = () =>
  fresh(() =>
    setTrashed(
      store.books.filter((b) => b.trashed).map((b) => b.key),
      false,
    ),
  );

// --- Backup -------------------------------------------------------------------------------------------------------

function renderImport() {
  $("import-confirm").hidden = !pendingImport;
  $("backup-actions").hidden = !!pendingImport;
  if (!pendingImport) return;
  const plan = planBackup(pendingImport);
  $("import-match").textContent = `${count.format(plan.matched)} of ${plural(pendingImport.books.length, "PDF")} in the backup found in the added folders${plan.unmatched ? `; ${count.format(plan.unmatched)} not found` : ""}.`;
  $("import-apply").disabled = plan.matched === 0;
  $("import-missing").hidden = plan.missing.length === 0;
  // A backup folder not added yet: the user picks it, and its PDFs are matched by its name and their paths.
  $("missing-list").replaceChildren(
    ...plan.missing.map((folder) => {
      const add = el("button", { type: "button", className: "btn btn-small", textContent: "Add folder…" });
      add.setAttribute("aria-label", `Add folder ${baseName(folder)}…`);
      add.onclick = () =>
        fresh(async () => {
          const f = await addFolder();
          if (!f) return;
          added = added.filter((a) => a.id !== f.id); // it's in now, whatever Cancel takes back
          removed.delete(f.id);
          changed();
        }, "backup-error");
      return el("li", { className: "settings-folder" }, icon(ICONS.folder), el("span", { className: "grow", textContent: folder }), add);
    }),
  );
}

$("add-folder").onclick = () =>
  busy(async () => {
    const f = await call("folders.add");
    if (!f) return;
    removed.delete(f.id); // picked again after removing it
    if (!store.folders.some((x) => x.id === f.id) && !added.some((x) => x.id === f.id)) added.push(f);
    changed();
  });
$("scan").onclick = () => fresh(scan);
$("export").onclick = () =>
  busy(async () => {
    $("backup-status").textContent = "";
    if (await exportBackup()) $("backup-status").textContent = `Exported ${plural(store.books.length, "PDF")} and ${plural(store.folders.length, "folder")}.`;
  }, "backup-error");
$("import").onclick = async () => {
  await fresh(async () => {
    $("backup-status").textContent = "";
    pendingImport = await readBackup();
    // Which of the backup's PDFs are on disk: the folders are read now, and every PDF found joins the catalog.
    if (pendingImport) await readFolders();
  }, "backup-error");
  if (pendingImport) $("import-cancel").focus();
};
$("import-cancel").onclick = () => {
  pendingImport = null;
  render();
  $("import").focus();
};
$("import-apply").onclick = () =>
  fresh(async () => {
    if (!pendingImport) return;
    if (store.loadFailed) throw new Error("The saved details couldn't be read, so nothing is replaced.");
    const plan = await importBackup(pendingImport);
    pendingImport = null;
    $("backup-status").textContent = `Imported the details of ${plural(plan.matched, "PDF")}.`;
  }, "backup-error");

// --- Page cache ---------------------------------------------------------------------------------------------------

const sizeMb = (mb) => (mb >= 1024 ? unit(mb / 1024, "gigabyte") : unit(mb, "megabyte"));

function showCache(info) {
  $("cache-usage").textContent = `${count.format(info.files)} files, ${sizeMb(info.bytes / 1024 / 1024)}`;
  $("cache-clear").disabled = info.files === 0;
  const limit = limitDraft ?? store.data.pageCacheMb ?? DEFAULT_LIMIT_MB;
  const choices = LIMITS_MB.includes(limit) ? LIMITS_MB : [limit, ...LIMITS_MB];
  $("cache-limit").replaceChildren(...choices.map((mb) => el("option", { value: String(mb), textContent: mb === 0 ? "Off" : sizeMb(mb), selected: mb === limit })));
}

async function cacheAction(action, done = "") {
  $("cache-status").textContent = "";
  showError("cache-error", null);
  try {
    showCache(await action());
    $("cache-status").textContent = done;
  } catch (e) {
    showError("cache-error", `Couldn't do that. ${e.message ?? e}`);
  }
}

$("start-reading").onchange = (e) => {
  const on = e.target.checked;
  startDraft = on === (store.data.startScreen !== false) ? null : on;
  changed();
};
$("cache-limit").onchange = (e) => {
  const mb = Number(e.target.value);
  limitDraft = mb === (store.data.pageCacheMb ?? DEFAULT_LIMIT_MB) ? null : mb;
  changed();
};
$("cache-clear").onclick = () => cacheAction(clearCache, "Cleared.");

// The panel's frame is as tall as its content (0 while its section is hidden), and tall enough for an open dialog.
const fitFrame = new ResizeObserver(() => {
  const panel = $("panel").getBoundingClientRect().height;
  const dialog = $("prompt-dialog").open ? $("prompt-dialog").getBoundingClientRect().height + 32 : 0;
  if (panel > 0) call("ui.setHeight", Math.ceil(Math.max(panel, dialog)) + 4).catch(() => {});
});
fitFrame.observe($("panel"));
fitFrame.observe($("prompt-dialog"));

useTheme();
busy(async () => {
  await load();
  resetPrompt();
  render();
  await cacheAction(trim);
});
// Kolly AI's settings get their own tab, only when Kolly is there.
const tabs = [
  [$("tab-general"), $("general")],
  [$("tab-ai"), $("ai-section")],
];
function showTab(at) {
  tabs.forEach(([tab, panel], i) => {
    tab.setAttribute("aria-selected", String(i === at));
    tab.tabIndex = i === at ? 0 : -1;
    panel.hidden = i !== at;
  });
}
tabs.forEach(([tab], i) => tab.addEventListener("click", () => showTab(i)));
// Left/Right (and Home/End) move between the tabs, as the app's own tabs do.
$("tabs").addEventListener("keydown", (event) => {
  const at = tabs.findIndex(([tab]) => tab.tabIndex === 0);
  const to = { ArrowRight: (at + 1) % tabs.length, ArrowLeft: (at - 1 + tabs.length) % tabs.length, Home: 0, End: tabs.length - 1 }[event.key];
  if (to === undefined) return;
  event.preventDefault();
  showTab(to);
  tabs[to][0].focus();
});
call("addons.request", "kolly-ai", { type: "status" }).then(
  () => ($("tabs").hidden = false),
  () => {},
);
