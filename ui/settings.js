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
import { reportParts, syncRunner, syncText } from "./drivethrurpg-ui.js";
import { LANGUAGES, METHODS, METHOD_NAMES, promptProblem, taggingOf } from "./ai.js";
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

function render() {
  $("start-reading").checked = startDraft ?? store.data.startScreen !== false;
  renderFolders();
  renderDrpg();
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
  filename: "Only the file name. Fastest and cheapest.",
  text: "The text of every page (up to about 100,000 characters). Fast and cheap; can't read scanned PDFs.",
  thumbnail: "The cover image. Needs a model that can read images.",
  pages: "The pages as small images, the first 50 at most (cover, credits, contents, introduction). Slower and costlier than text; reads scanned PDFs.",
  pdf: "The original PDF (at most 30 MB). Also reads scanned PDFs.",
};
$("tag-language").replaceChildren(...Object.entries(LANGUAGES).map(([value, label]) => el("option", { value, textContent: label })));
$("ai-method").replaceChildren(...METHODS.map((m) => el("option", { value: m, textContent: METHOD_NAMES[m] })));
$("tag-language").onchange = (e) => setTagging({ tagLanguage: e.target.value });
$("ai-method").onchange = (e) => setTagging({ method: e.target.value });
$("vocabulary-only").onchange = (e) => setTagging({ vocabularyOnly: e.target.checked });
// Out of range goes back to what it was.
$("skip-with-tags").onchange = (e) => setTagging({ skipWithTags: (e.target.checkValidity() && e.target.valueAsNumber) || tagging().skipWithTags });
$("max-tags").onchange = (e) => setTagging({ maxTags: (e.target.checkValidity() && e.target.valueAsNumber) || tagging().maxTags });

const vocabularyField = tagInput({ id: "prompt-vocabulary", suggestions: [] });
$("prompt-vocabulary-slot").replaceWith(vocabularyField.element);
/** The prompt being edited (its index), or -1 for a new one. */
let editingPrompt = -1;

function resetPrompt() {
  editingPrompt = -1;
  $("prompt-name").value = $("prompt-text").value = "";
  vocabularyField.reset([], tagsInUse());
  showError("prompt-error", null);
}
const tagsInUse = () => [...new Set(store.books.flatMap((b) => b.tags))].sort(compareNames);

function renderTagging() {
  const t = tagging();
  $("tag-language").value = t.tagLanguage;
  $("ai-method").value = t.method;
  $("ai-method-help").textContent = METHOD_HELP[t.method];
  $("skip-with-tags").value = String(t.skipWithTags);
  $("max-tags").value = String(t.maxTags);
  $("vocabulary-only").checked = t.vocabularyOnly;
  $("no-prompts").hidden = t.prompts.length > 0;
  $("prompts").hidden = !t.prompts.length;
  $("prompts").replaceChildren(
    ...t.prompts.map((p, i) => {
      const edit = el("button", { type: "button", className: "btn small", textContent: "Edit" });
      edit.setAttribute("aria-label", `Edit ${p.name}`);
      edit.onclick = () => {
        editingPrompt = i;
        $("prompt-name").value = p.name;
        $("prompt-text").value = p.text;
        vocabularyField.reset(p.vocabulary, tagsInUse());
        showError("prompt-error", null);
        render();
        $("prompt-name").focus();
      };
      const remove = el("button", { type: "button", className: "btn small", textContent: "Delete" });
      remove.setAttribute("aria-label", `Delete ${p.name}`);
      remove.onclick = () => {
        if (editingPrompt === i) resetPrompt();
        else if (editingPrompt > i) editingPrompt--;
        setTagging({ prompts: t.prompts.filter((_, j) => j !== i) });
      };
      const vocabulary = p.vocabulary.length ? ` · Vocabulary: ${plural(p.vocabulary.length, "tag")}` : "";
      return el("li", { className: "settings-folder" }, el("span", { className: "grow", textContent: `${p.name}: ${p.text}${vocabulary}` }), edit, remove);
    }),
  );
  $("prompt-submit").textContent = editingPrompt >= 0 ? "Update prompt" : "Add prompt";
  $("prompt-cancel").hidden = editingPrompt < 0;
}

$("prompt-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const prompts = [...tagging().prompts];
  const prompt = { name: $("prompt-name").value.trim(), text: $("prompt-text").value.trim(), vocabulary: [...vocabularyField.tags] };
  const problem = promptProblem(prompts, prompt, editingPrompt);
  if (problem) return showError("prompt-error", problem);
  if (editingPrompt >= 0) prompts[editingPrompt] = prompt;
  else prompts.push(prompt);
  resetPrompt();
  setTagging({ prompts });
});
$("prompt-cancel").onclick = () => {
  resetPrompt();
  render();
};

// --- DriveThruRPG: Check, Quick sync and Full sync (actions; the settings are in Settings → Integrations) ----------

const drpgOn = () => {
  const d = store.data.drivethrurpg;
  return !!d?.on && store.folders.some((f) => f.id === d.folder);
};
const drpgRun = syncRunner(() => renderDrpg());

function renderDrpg() {
  $("drpg-section").hidden = !drpgOn();
  for (const b of document.querySelectorAll("#drpg-section [data-mode]")) b.disabled = !!drpgRun.progress || !!store.scanning;
  $("drpg-status").textContent = drpgRun.progress ? syncText(drpgRun.progress) : "";
  $("drpg-cancel").hidden = !drpgRun.progress;
  $("drpg-cancel").disabled = drpgRun.cancelled;
}

/** Runs a check or sync and shows its report here; a sync that brought files scans. It stops if Settings closes. */
async function runSync(mode) {
  if (drpgRun.progress || !drpgOn()) return;
  showError("drpg-error", null);
  $("drpg-report").hidden = true;
  const report = await drpgRun.start(store.data.drivethrurpg.folder, mode, (e) => showError("drpg-error", e));
  if (!report) return;
  $("drpg-report").replaceChildren(...reportParts(report));
  $("drpg-report").hidden = false;
  if (!report.check && report.new.length + report.updated.length) await scan().catch((e) => showError("drpg-error", e));
  render();
}

for (const b of document.querySelectorAll("#drpg-section [data-mode]")) b.onclick = () => runSync(b.dataset.mode);
$("drpg-cancel").onclick = () => drpgRun.cancel();

/** DriveThruRPG may have been switched on or off in Integrations (and saved) while this panel stayed open. */
async function refreshDrpg() {
  const saved = await call("storage.get").catch(() => null);
  if (saved && typeof saved === "object") store.data.drivethrurpg = saved.drivethrurpg;
  renderDrpg();
}

function renderFolders() {
  const live = store.books.filter((b) => !b.trashed);
  const shown = [...store.folders.filter((f) => !removed.has(f.id)), ...added];
  $("folders").replaceChildren(
    ...shown.map((f) => {
      const isNew = added.includes(f);
      if (removing === f.id) {
        const keep = el("button", { type: "button", className: "btn small", textContent: "Keep" });
        keep.onclick = () => ((removing = null), render());
        const remove = el("button", { type: "button", className: "btn small danger", textContent: "Remove" });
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
          ? el("span", { className: "problem", textContent: "Can't read" })
          : el("span", { className: "muted", textContent: count.format(live.filter((b) => b.folder === f.id).length) });
      const x = el("button", { type: "button", className: "btn icon-only" }, icon(ICONS.x));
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
  $("scan").disabled = !!store.scanning || !!drpgRun.progress || hasChanges(); // scanning waits for Save
  const s = store.scanning;
  $("found").textContent = s ? (s.total === null ? "Scanning…" : `Making covers ${count.format(s.done)} of ${count.format(s.total)}…`) : any ? `${plural(store.books.length, "PDF")} found` : "";
}

function renderTrash() {
  const trashed = store.books.filter((b) => b.trashed);
  $("trash-title").textContent = `Trash (${count.format(trashed.length)})`;
  $("trash-empty").hidden = trashed.length > 0;
  $("trash").hidden = $("restore-all").hidden = trashed.length === 0;
  $("trash").replaceChildren(
    ...trashed.map((b) => {
      const restore = el("button", { type: "button", className: "btn small", textContent: "Restore" });
      restore.setAttribute("aria-label", `Restore ${b.name}`);
      restore.onclick = () => {
        setTrashed([b.key], false);
        render();
      };
      return el("li", { className: "settings-folder" }, el("span", { className: "grow", textContent: b.name }), restore);
    }),
  );
}
$("restore-all").onclick = () => {
  setTrashed(
    store.books.filter((b) => b.trashed).map((b) => b.key),
    false,
  );
  render();
};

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
      const add = el("button", { type: "button", className: "btn small", textContent: "Add folder…" });
      add.setAttribute("aria-label", `Add folder ${baseName(folder)}…`);
      add.onclick = () => busy(addFolder, "backup-error");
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
$("scan").onclick = () => busy(scan);
$("export").onclick = () =>
  busy(async () => {
    $("backup-status").textContent = "";
    if (await exportBackup()) $("backup-status").textContent = `Exported ${plural(store.books.length, "PDF")} and ${plural(store.folders.length, "folder")}.`;
  }, "backup-error");
$("import").onclick = async () => {
  await busy(async () => {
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
  busy(async () => {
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

// The panel's frame is as tall as its content.
// It's 0 while its section is hidden: shown again, the DriveThruRPG part is read again too.
let lastHeight = 0;
new ResizeObserver(() => {
  const height = Math.ceil($("panel").getBoundingClientRect().height);
  if (height > 0 && lastHeight === 0 && !store.loadFailed) refreshDrpg();
  lastHeight = height;
  if (height > 0) call("ui.setHeight", height + 4).catch(() => {});
}).observe($("panel"));

useTheme();
busy(async () => {
  await load();
  resetPrompt();
  render();
  await cacheAction(trim);
});
// Kolly AI's settings show only when Kolly is there.
call("addons.request", "kolly-ai", { type: "status" }).then(
  () => ($("ai-section").hidden = false),
  () => {},
);
