// Settings → Library: the folders behind the Local PDF's tab (add, remove, scan) and backups. The tab loads again
// when Settings closes, so it shows the changes.
import { call, useTheme } from "./koldron.js";
import { addFolder, applyBackup, el, exportBackup, icon, load, plural, readBackup, removeFolder, scan, store } from "./store.js";

const $ = (id) => document.getElementById(id);
const X_PATH = "M18 6l-12 12M6 6l12 12";
let removing = null; // the folder whose ✕ asks to confirm
let pendingImport = null;

function showError(e) {
  $("error").textContent = e ? String(e.message ?? e) : "";
  $("error").hidden = !e;
}
store.onError = showError;

/** Runs an action with the buttons off, showing its error. */
async function busy(action) {
  const buttons = [...document.querySelectorAll("button")];
  buttons.forEach((b) => (b.disabled = true));
  showError(null);
  try {
    await action();
  } catch (e) {
    showError(e);
  } finally {
    buttons.forEach((b) => (b.disabled = false));
    render();
  }
}

function render() {
  const live = store.books.filter((b) => !b.trashed);
  $("folders").replaceChildren(
    ...store.folders.map((f) => {
      if (removing === f.id) {
        const keep = el("button", { type: "button", textContent: "Keep" });
        keep.onclick = () => ((removing = null), render());
        const remove = el("button", { type: "button", className: "danger", textContent: "Remove" });
        remove.onclick = () => busy(async () => ((removing = null), await removeFolder(f.id)));
        queueMicrotask(() => keep.focus());
        return el("li", { className: "confirm" }, el("p", { textContent: `Remove ${f.name}? Its files stay.` }), el("div", { className: "row" }, keep, remove));
      }
      const unreadable = store.scans.get(f.id) instanceof Error;
      const count = unreadable ? el("span", { className: "problem", textContent: "Can't read" }) : el("span", { className: "muted", textContent: live.filter((b) => b.folder === f.id).length });
      const x = el("button", { type: "button", className: "icon" }, icon(X_PATH));
      x.setAttribute("aria-label", `Remove ${f.name}`);
      x.onclick = () => ((removing = f.id), render());
      return el("li", { className: "settings-folder" }, el("span", { className: "grow", textContent: f.name }), count, x);
    }),
  );
  $("folders").hidden = store.folders.length === 0;
  $("scan").hidden = store.folders.length === 0;
  $("import-apply").disabled = !pendingImport?.matches.length;
  $("found").textContent = store.folders.length ? `${plural(live.length, "PDF")} found` : "";
}

$("add-folder").onclick = () => busy(addFolder);
$("scan").onclick = () => busy(scan);
$("export").onclick = () =>
  busy(async () => {
    if (await exportBackup()) call("ui.notify", `Backup of ${plural(store.books.length, "PDF")} saved.`).catch(() => {});
  });
$("import").onclick = async () => {
  await busy(async () => {
    pendingImport = await readBackup();
    if (!pendingImport) return;
    const { matches, unmatched } = pendingImport;
    $("import-question").textContent =
      `Replace the details of ${plural(matches.length, "PDF")} with the backup's? Export first to keep the current ones.` +
      (unmatched ? ` ${plural(unmatched, "entry", "entries")} match no PDF here.` : "");
    $("import-confirm").hidden = false;
  });
  if (pendingImport) $("import-cancel").focus(); // once busy has turned the buttons back on
};
$("import-cancel").onclick = () => ((pendingImport = null), ($("import-confirm").hidden = true));
$("import-apply").onclick = () => {
  if (!pendingImport) return;
  applyBackup(pendingImport.matches);
  if (!store.loadFailed) call("ui.notify", `Details of ${plural(pendingImport.matches.length, "PDF")} imported.`).catch(() => {});
  pendingImport = null;
  $("import-confirm").hidden = true;
  render();
};

// The panel's frame is as tall as its content.
new ResizeObserver(() => call("ui.setHeight", Math.ceil($("panel").getBoundingClientRect().height) + 4).catch(() => {})).observe($("panel"));

useTheme();
busy(load);
