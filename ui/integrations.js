// Settings → Integrations: DriveThruRPG for Local PDF's. Switched on, it keeps a sync folder (one of Local PDF's
// folders) in step with the DM's purchases; the key is kept in the system keychain (secrets.*). Every change here
// waits for the Settings dialog's Save. The sync itself runs from the Local PDF's tab, which loads again when Settings
// closes.
import { call, onSettings, setUnsaved, useTheme } from "./koldron.js";
import { el, flush, load, save, store, withControlsOff } from "./store.js";
import { KEY_SECRET, checkKey } from "./drivethrurpg.js";

const $ = (id) => document.getElementById(id);
const ADD_FOLDER = "add";
const saved = () => ({ on: false, folder: null, autosync: false, ...store.data.drivethrurpg });
let keySaved = false;

// Not saved yet: the switch, folder and Autosync on scan, a folder added for it (the app already lets the addon read it; Cancel takes
// that back), a new key typed, or the saved key to remove.
let draft = { on: false, folder: null, autosync: false };
let addedFolder = null;
let replacingKey = false;
let removingKey = false;
const typedKey = () => $("drpg-key").value.trim();
const hasChanges = () => draft.on !== saved().on || draft.folder !== saved().folder || draft.autosync !== saved().autosync || !!typedKey() || removingKey;

function reset() {
  draft = { ...saved() };
  addedFolder = null;
  replacingKey = removingKey = false;
  $("drpg-key").value = "";
}

function changed() {
  setUnsaved(hasChanges());
  render();
}

function showError(e) {
  $("drpg-error").textContent = e ? String(e.message ?? e) : "";
  $("drpg-error").hidden = !e;
}
store.onError = showError;

/** Runs an action with the controls off, showing its error. */
const busy = (action) => withControlsOff(action, showError, "button, select, input").finally(render);

function render() {
  $("drpg-on").checked = draft.on;
  $("drpg-autosync").checked = draft.autosync;
  $("drpg-setup").hidden = !draft.on;
  $("drpg-key-saved").hidden = !keySaved || replacingKey || removingKey;
  $("drpg-key-removed").hidden = !removingKey;
  $("drpg-key-new").hidden = (keySaved && !replacingKey) || removingKey;
  $("drpg-key-cancel").hidden = !replacingKey;
  const folders = addedFolder ? [...store.folders, addedFolder] : store.folders;
  const options = [el("option", { value: "", textContent: "Choose a folder…" }), ...folders.map((f) => el("option", { value: f.id, textContent: f.name })), el("option", { value: ADD_FOLDER, textContent: "Add folder…" })];
  $("drpg-folder").replaceChildren(...options);
  $("drpg-folder").value = folders.some((f) => f.id === draft.folder) ? draft.folder : "";
}

onSettings(async (action) => {
  if (action === "discard") {
    if (addedFolder) await call("folders.remove", addedFolder.id).catch(() => {}); // only a folder it may still read
  } else {
    const key = typedKey();
    if (key) {
      await checkKey(key); // a refused key saves nothing here
      await call("secrets.set", KEY_SECRET, key);
      keySaved = true;
    }
    if (removingKey) {
      await call("secrets.delete", KEY_SECRET);
      keySaved = false;
    }
    await load(); // the latest saved details: another panel may have saved since this one opened
    store.data.drivethrurpg = { on: draft.on, folder: draft.folder, autosync: draft.autosync };
    if (addedFolder) store.data.scanPending = true; // the tab scans the new folder when it next loads
    save();
    await flush();
  }
  reset();
  changed();
});

$("drpg-on").onchange = () => {
  draft.on = $("drpg-on").checked;
  changed();
};
$("drpg-autosync").onchange = () => {
  draft.autosync = $("drpg-autosync").checked;
  changed();
};
$("drpg-key").oninput = () => setUnsaved(hasChanges());
$("drpg-key-replace").onclick = () => {
  replacingKey = true;
  render();
  $("drpg-key").focus();
};
$("drpg-key-cancel").onclick = () => {
  replacingKey = false;
  $("drpg-key").value = "";
  changed();
};
$("drpg-key-remove").onclick = () => {
  removingKey = true;
  changed();
};
$("drpg-key-undo").onclick = () => {
  removingKey = false;
  changed();
};
$("drpg-folder").onchange = () =>
  busy(async () => {
    let id = $("drpg-folder").value || null;
    if (id === ADD_FOLDER) {
      const f = await call("folders.add");
      if (f && !store.folders.some((x) => x.id === f.id)) {
        if (addedFolder && addedFolder.id !== f.id) await call("folders.remove", addedFolder.id).catch(() => {});
        addedFolder = f;
      }
      id = f?.id ?? draft.folder;
    }
    draft.folder = id;
    changed();
  });

// The panel's frame is as tall as its content.
new ResizeObserver(() => call("ui.setHeight", Math.ceil($("panel").getBoundingClientRect().height) + 4).catch(() => {})).observe($("panel"));

useTheme();
busy(async () => {
  await load();
  keySaved = !!(await call("secrets.get", KEY_SECRET).catch(() => null));
  reset();
});
