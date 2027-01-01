// Local PDF's: the DM's own PDFs from folders on their computer, in a Library tab, as Masters Companion's Local PDF's
// tab. Folders are added and removed, backups made and the trash emptied in Settings → Library (settings.js); the
// files are never changed. The reader is a history step (ui.navigate), so the app's Back returns to the grid.
import { call, onContext, useTheme } from "./koldron.js";
import { NO_FILTERS, SORTS, compareNames, listedTags, passes, sortPdfs, startsDescending, tagCounts, tagCountsInView } from "./filters.js";
import { rangeSelector } from "./rangeSelect.js";
import { shownEntries } from "./reading.js";
import { tagsOn } from "./tags.js";
import { tagInput } from "./taginput.js";
import { openReader, closeReader, readerKey, renderReaderBar, turn } from "./reader.js";
import { renderPanel } from "./panel.js";
import { ICONS, el, icon, load, modifier, modifierName, plural, publishSearch, save, saveDetails, scan, setBookmark, setTrashed, setView, store, tagMany, typing, update, view } from "./store.js";
import { cover } from "./pdf.js";
import { syncRunner, syncText } from "./drivethrurpg-ui.js";
import { kollyStatus, openAiDialog } from "./aidialog.js";
import { indexed } from "./pdfindex.js";

const $ = (id) => document.getElementById(id);
const count = new Intl.NumberFormat();

/** The grid's filters and selection, for this page's life (the app keeps where the reader is in the address). */
const ui = {
  folder: null,
  /** Picked tags, lower case. */
  picked: new Set(),
  untaggedOnly: false,
  short: null,
  long: null,
  indexed: null,
  text: "",
  sort: { key: "name", descending: false },
  tagSearch: "",
  moreTags: false,
  selected: new Set(),
  confirmingTrash: false,
  /** The PDF whose ⓘ is pressed (its details beside the covers). */
  info: null,
  gridScroll: 0,
};

function showError(e) {
  $("error").textContent = e ? `Couldn't do that. ${e.message ?? e}` : "";
  $("error").hidden = !e;
}
store.onError = showError;

// --- What's shown -------------------------------------------------------------------------------------------------

/** AI search is on in Kolly: only then the filter Indexed for Kolly shows. `inIndex`: the keys of the PDFs that are. */
let searchOn = false;
let inIndex = new Set();
async function loadIndexed() {
  if (!searchOn) return;
  inIndex = await indexed(store.books);
  refresh();
}

/** The PDFs not in the trash: everything here works on these. */
const inLibrary = () => store.books.filter((b) => !b.trashed);
// A folder removed in Settings stops filtering.
const folder = () => (ui.folder && store.folders.some((f) => f.id === ui.folder) ? ui.folder : null);
const counts = () => tagCounts(inLibrary());
const activeTags = () => {
  const known = new Set(counts().map((c) => c.tag.toLowerCase()));
  return [...ui.picked].filter((t) => known.has(t));
};
const filters = () => ({ ...NO_FILTERS, folder: folder(), tags: activeTags(), untaggedOnly: ui.untaggedOnly, short: ui.short, long: ui.long, indexed: searchOn ? ui.indexed : null, inIndex, text: ui.text });
export const shown = () => {
  const f = filters();
  return sortPdfs(
    inLibrary().filter((b) => passes(b, f)),
    ui.sort,
  );
};
export const book = (key) => store.books.find((b) => b.key === key);
const selectedBooks = () => inLibrary().filter((b) => ui.selected.has(b.key));
const allTags = () => counts().map((c) => c.tag).sort(compareNames);

/** The Library's filters, kept with Continue reading and put back from it. */
export const snapshot = () => ({ folder: ui.folder, tags: [...ui.picked], untaggedOnly: ui.untaggedOnly, short: ui.short, long: ui.long, indexed: ui.indexed, text: ui.text, sort: { ...ui.sort } });
function restoreFilters(f) {
  if (!f) return;
  ui.folder = f.folder ?? null;
  ui.picked = new Set(f.tags ?? []);
  ui.untaggedOnly = !!f.untaggedOnly;
  ui.short = f.short ?? null;
  ui.long = f.long ?? null;
  ui.indexed = f.indexed ?? null;
  ui.text = f.text ?? "";
  $("filter").value = ui.text;
  ui.sort = f.sort && typeof f.sort === "object" ? { key: f.sort.key ?? "name", descending: !!f.sort.descending } : { key: "name", descending: false };
}

export function refresh() {
  const list = shown(); // filtered and sorted once for the whole page
  renderSidebar(list);
  renderToolbar(list);
  renderGrid(list);
  renderPanel();
  if (readerKey()) renderReaderBar();
}

// --- Sidebar ------------------------------------------------------------------------------------------------------

// Hidden by the app's button in the Library header ("sidebar": true in addon.json), told as sidebarHidden in the context.
// The column starts hidden in the HTML and first shows here, already in the right state, so it never slides on load.
let sidebarHidden = false;

function renderSidebar(list = shown()) {
  $("sidebar").hidden = false;
  $("sidebar").classList.toggle("collapsed", sidebarHidden);
  $("sidebar").inert = sidebarHidden;

  const folded = view("folded", []);
  for (const section of document.querySelectorAll(".section")) {
    const id = section.dataset.section;
    const title = section.querySelector(".section-title");
    if (!title.querySelector("svg")) title.prepend(icon(ICONS.chevronDown));
    title.setAttribute("aria-expanded", String(!folded.includes(id)));
    section.querySelector(".section-body").hidden = folded.includes(id);
  }

  const live = inLibrary();
  const current = folder();
  const row = (id, label, iconPath) => {
    const button = el("button", { type: "button", className: "folder" }, icon(iconPath), el("span", { className: "folder-name", textContent: label }));
    const n = live.filter((b) => !id || b.folder === id).length;
    button.append(el("span", { className: "count", textContent: count.format(n) }));
    if (id && store.scans.get(id) instanceof Error) button.append(el("span", { className: "problem", textContent: "Can't read" }));
    if (current === id) button.setAttribute("aria-current", "page");
    button.onclick = () => {
      ui.folder = id;
      refresh();
    };
    return el("li", {}, button);
  };
  $("folder-list").replaceChildren(row(null, "All folders", ICONS.home), ...store.folders.map((f) => row(f.id, f.name, ICONS.folder)));

  const f = filters();
  const all = counts();
  const inView = tagCountsInView(live, list, f);
  const chips = [];
  // "No tags" isn't a tag name, so it's left out while searching tags.
  if (!ui.tagSearch.trim()) {
    const none = el("button", { type: "button", className: "chip muted italic", textContent: "No tags" });
    none.setAttribute("aria-pressed", String(ui.untaggedOnly));
    none.onclick = () => {
      ui.untaggedOnly = !ui.untaggedOnly;
      if (ui.untaggedOnly) ui.picked.clear();
      refresh();
    };
    chips.push(none);
  }
  for (const { tag } of listedTags(all, ui.tagSearch, ui.moreTags)) {
    const n = inView.get(tag.toLowerCase()) ?? 0;
    const off = n === 0 && !ui.picked.has(tag.toLowerCase()); // adding it would leave nothing
    // aria-disabled, not disabled: it stays focusable, and its description says why.
    const chip = el("button", { type: "button", className: "chip", textContent: `${tag} (${count.format(n)})` });
    chip.setAttribute("aria-pressed", String(ui.picked.has(tag.toLowerCase())));
    if (off) {
      chip.setAttribute("aria-disabled", "true");
      chip.setAttribute("aria-describedby", "tag-hint");
    }
    chip.onclick = () => {
      if (off) return;
      const key = tag.toLowerCase();
      if (ui.picked.has(key)) ui.picked.delete(key);
      else {
        ui.picked.add(key);
        ui.untaggedOnly = false; // a picked tag means having tags
      }
      refresh();
    };
    chips.push(chip);
  }
  if (!ui.tagSearch.trim() && all.length > 10) {
    const more = el("button", { type: "button", className: "chip muted", textContent: ui.moreTags ? "Show less" : "Show more" });
    more.onclick = () => {
      ui.moreTags = !ui.moreTags;
      renderSidebar();
    };
    chips.push(more);
  }
  const focusedChip = document.activeElement?.closest?.("#chips") ? [...$("chips").children].indexOf(document.activeElement) : -1;
  $("chips").replaceChildren(...chips);
  if (focusedChip >= 0) ($("chips").children[focusedChip] ?? $("chips").lastElementChild)?.focus();

  for (const group of document.querySelectorAll(".yes-no")) {
    const name = group.dataset.filter;
    if (name === "indexed") group.hidden = !searchOn;
    for (const b of group.querySelectorAll("button")) {
      const on = ui[name] === b.dataset.value;
      b.setAttribute("aria-pressed", String(on));
      // Like a tag: greyed when picking it would leave nothing.
      const off = !on && !live.some((book) => passes(book, { ...f, [name]: b.dataset.value }));
      if (off) {
        b.setAttribute("aria-disabled", "true");
        b.setAttribute("aria-describedby", "tag-hint");
      } else {
        b.removeAttribute("aria-disabled");
        b.removeAttribute("aria-describedby");
      }
    }
  }
}

// --- Toolbar ------------------------------------------------------------------------------------------------------

function renderToolbar(list = shown()) {
  const all = inLibrary();
  $("count").textContent = `${count.format(list.length)} of ${count.format(all.length)}`;
  $("sort").value = ui.sort.key;
  $("direction").firstElementChild.textContent = ui.sort.descending ? "↓" : "↑";
  $("direction").setAttribute("aria-label", `${ui.sort.descending ? "Descending" : "Ascending"}: click to reverse`);
  const cards = view("cards", false);
  // The icon shows the view it switches to.
  $("view-toggle").replaceChildren(icon(cards ? ICONS.grid : ICONS.rows));
  $("view-toggle").setAttribute("aria-label", cards ? "Switch to compact view" : "Switch to card view (with tags and short description)");
  const s = store.scanning;
  $("scan-status").textContent = drpgRun.progress ? syncText(drpgRun.progress) : s ? (s.total === null ? "Scanning…" : `Making covers ${count.format(s.done)} of ${count.format(s.total)}…`) : "";
  $("scan").disabled = !!s || !!drpgRun.progress;
  $("drpg-cancel").hidden = !drpgRun.progress;
  $("drpg-cancel").disabled = drpgRun.cancelled;
  $("ai-auto").hidden = !aiReady;
  renderContinue();
  renderPill(list);
}

function renderPill(all = shown()) {
  const pill = $("selection");
  const chosen = selectedBooks();
  if (!chosen.length) ui.confirmingTrash = false;
  pill.hidden = chosen.length === 0;
  if (!chosen.length) {
    pill.replaceChildren();
    measureToolbar();
    return;
  }
  if (ui.confirmingTrash) {
    // Escape cancels; Cancel has the focus, so Enter right after Delete doesn't trash anything.
    pill.setAttribute("role", "alertdialog");
    pill.setAttribute("aria-labelledby", "trash-text");
    pill.removeAttribute("aria-label");
    const cancel = el("button", { type: "button", className: "sel-btn", textContent: "Cancel" });
    cancel.onclick = () => {
      ui.confirmingTrash = false;
      renderPill();
    };
    const confirm = el("button", { type: "button", className: "sel-btn danger", textContent: "Move to the trash" });
    confirm.onclick = trashSelected;
    pill.replaceChildren(el("span", { id: "trash-text", className: "selected-count", textContent: `Move ${plural(chosen.length, "PDF")} to the trash?` }), cancel, confirm);
    requestAnimationFrame(() => cancel.focus());
  } else {
    const label = `${count.format(chosen.length)} selected`;
    pill.setAttribute("role", "group");
    pill.setAttribute("aria-label", label);
    pill.removeAttribute("aria-labelledby");
    const allShownSelected = all.length > 0 && all.every((b) => ui.selected.has(b.key));
    const edit = el("button", { type: "button", className: "sel-btn primary", textContent: "Edit tags" });
    edit.onclick = openTagsDialog;
    const toggle = el("button", { type: "button", className: "sel-btn", textContent: allShownSelected ? "Deselect all shown" : "Select all shown" });
    toggle.onclick = () => {
      // Selecting replaces the selection: PDFs picked under an earlier filter don't stay selected out of sight.
      if (!allShownSelected) ui.selected.clear();
      for (const b of all) allShownSelected ? ui.selected.delete(b.key) : ui.selected.add(b.key);
      syncSelection();
    };
    const trash = el("button", { type: "button", className: "sel-btn clear" }, icon(ICONS.trash));
    trash.setAttribute("aria-label", `Move ${plural(chosen.length, "PDF")} to the trash (Delete)`);
    trash.onclick = askTrash;
    const clear = el("button", { type: "button", className: "sel-btn clear" }, icon(ICONS.x));
    clear.setAttribute("aria-label", "Clear selection");
    clear.onclick = () => {
      ui.selected.clear();
      syncSelection();
    };
    pill.replaceChildren(el("span", { className: "selected-count", textContent: label }), edit, toggle, trash, clear);
  }
  measureToolbar();
}

// When the toolbar can't fit everything on one row, the selection pill moves to a row of its own below, so the view
// switch and Scan folders stay up top. Measured, as the pill's width changes with what's in it.
function measureToolbar() {
  const toolbar = $("toolbar");
  toolbar.classList.remove("pill-below");
  if ($("selection").hidden) return;
  const items = [...toolbar.children].filter((c) => !c.matches(".spacer, .row-break, [hidden], [popover]"));
  const gap = parseFloat(getComputedStyle(toolbar).columnGap) || 0;
  const needed = items.reduce((sum, c) => sum + c.getBoundingClientRect().width, 0) + gap * (items.length - 1);
  toolbar.classList.toggle("pill-below", needed > toolbar.clientWidth);
}
new ResizeObserver(measureToolbar).observe($("toolbar"));

function askTrash() {
  if (!selectedBooks().length) return;
  ui.confirmingTrash = true;
  renderPill();
}

/** Moves the selected PDFs to the trash (Settings → Library restores them). */
function trashSelected() {
  const keys = selectedBooks().map((b) => b.key);
  ui.confirmingTrash = false;
  if (!keys.length) return;
  setTrashed(keys, true);
  ui.selected.clear();
  if (keys.includes(ui.info)) ui.info = null;
  refresh();
  call("ui.notify", `${plural(keys.length, "PDF")} moved to the trash. Restore them in Settings → Library.`).catch(() => {});
}

// --- Continue reading ---------------------------------------------------------------------------------------------

function renderContinue() {
  const entries = shownEntries(store.data.reading, store.books);
  const last = entries[0];
  const main = $("continue");
  main.disabled = !last;
  if (last) main.setAttribute("aria-label", `Continue reading ${last.book.name} at page ${count.format(last.entry.page)}`);
  else main.removeAttribute("aria-label");
  if (!$("continue-more").firstChild) $("continue-more").append(icon(ICONS.chevronDown));
  const rows = entries.map(({ entry, book: b }) => {
    const open = el("button", { type: "button", className: "row" }, el("span", { className: "name", textContent: b.name }), el("span", { className: "page", textContent: `Page ${count.format(entry.page)}` }));
    open.onclick = () => continueWith(entry);
    const mark = el("button", { type: "button", className: "mark" }, icon(ICONS.bookmark, entry.bookmarked));
    mark.setAttribute("aria-pressed", String(entry.bookmarked));
    mark.setAttribute("aria-label", entry.bookmarked ? `Remove the bookmark of ${b.name}` : `Bookmark ${b.name}`);
    mark.onclick = () => {
      setBookmark(entry.key, !entry.bookmarked, entry.page, entry.filters);
      renderContinue();
      $("continue-list").querySelectorAll(".mark")[entries.indexOf(entries.find((x) => x.entry.key === entry.key))]?.focus();
    };
    return el("li", {}, open, mark);
  });
  $("continue-list").replaceChildren(...(rows.length ? rows : [el("li", { className: "empty", textContent: "Nothing read yet." })]));
}

function continueWith(entry) {
  if ($("continue-list").matches(":popover-open")) $("continue-list").hidePopover();
  restoreFilters(entry.filters);
  go({ pdf: entry.key, page: entry.page });
}

$("continue").onclick = () => {
  const last = shownEntries(store.data.reading, store.books)[0];
  if (last) continueWith(last.entry);
};
/** A popover list opens under its button, right-aligned with it. */
function under(list, button) {
  list.addEventListener("toggle", (e) => {
    if (e.newState !== "open") return;
    const at = button.getBoundingClientRect();
    list.style.top = `${at.bottom + 4}px`;
    list.style.right = `${innerWidth - at.right}px`;
  });
}
under($("continue-list"), $("continue-more"));

// --- DriveThruRPG -------------------------------------------------------------------------------------------------

/** Scan folders syncs first: DriveThruRPG on, with "Autosync on scan" ticked (Settings → Integrations) and a sync
 *  folder that's still one of the folders. Check and the syncs themselves are in Settings → Library. */
const autosync = () => {
  const d = store.data.drivethrurpg;
  return !!d?.on && !!d.autosync && store.folders.some((f) => f.id === d.folder);
};
const drpgRun = syncRunner(() => renderToolbar());

/** A quick sync before Scan folders, which scans next: shows only what went wrong. */
async function autosyncBeforeScan() {
  if (!autosync()) return;
  const report = await drpgRun.start(store.data.drivethrurpg.folder, "quick", (e) => notice(`DriveThruRPG sync failed. ${e?.message ?? e}`));
  if (report?.failed.length) notice(`${plural(report.failed.length, "DriveThruRPG file")} couldn't be downloaded: ${report.failed[0].problem}`);
}

/** A sync's news goes to the app's notifications (after the addon's name), not the page's error line. */
const notice = (message) => call("ui.notify", message.length > 200 ? `${message.slice(0, 199)}…` : message).catch(() => showError(new Error(message)));

$("drpg-cancel").onclick = () => drpgRun.cancel();

// --- Grid ---------------------------------------------------------------------------------------------------------

const covers = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      covers.unobserve(entry.target);
      const b = book(entry.target.dataset.key);
      if (b) cover(b).then((src) => entry.target.replaceChildren(el("img", { src, alt: "" })), () => {});
    }
  },
  { root: $("list"), rootMargin: "400px" },
);

/** Built cards by PDF key, kept while what they show stays the same, so a keystroke in the filter or a star doesn't
 *  build thousands of cards again (and their covers stay). */
const items = new Map();
/** What a card shows, apart from the selection, the pressed ⓘ and the star (updated in place). */
// The size and change time are in it too: a PDF changed on disk gets its new cover.
const looks = (b, cards) => JSON.stringify([b.size, b.modified, b.name, ...(cards ? [b.tags, b.short] : [])]).concat(cards ? "c" : "");

function buildItem(b, cards) {
  const pick = el("input", { type: "checkbox", className: "pick" });
  pick.setAttribute("aria-label", `Select ${b.name}`);
  // A mouse click doesn't move focus here (it would draw the focus ring); the keyboard still can.
  pick.onmousedown = (e) => e.preventDefault();
  pick.onclick = (e) => {
    pickRange(b.key, e.shiftKey, shown().map((x) => x.key), ui.selected);
    // The selection decides whether it's ticked, not the checkbox's own toggle (a Shift+click can leave it as it was).
    syncSelection();
  };
  const info = el("button", { type: "button", className: "info-btn" }, icon(ICONS.info));
  info.setAttribute("aria-label", `Details of ${b.name}`);
  info.onclick = () => {
    ui.info = ui.info === b.key ? null : b.key;
    syncInfo();
    renderPanel();
  };
  // A favourite's star always shows; the others on hover or focus (always on touch screens).
  const star = el("button", { type: "button", className: "star-btn" });
  star.setAttribute("aria-label", `Favourite: ${b.name}`);
  star.onmousedown = (e) => e.preventDefault();
  star.onclick = () => toggleStar(b.key);
  const coverBox = el("span", { className: "cover" });
  coverBox.dataset.key = b.key;
  covers.observe(coverBox);
  const card = el("button", { type: "button", className: "card" }, coverBox);
  if (cards) {
    const infoText = el("span", { className: "info" }, el("span", { className: "name", textContent: b.name }));
    if (b.tags.length) infoText.append(el("span", { className: "tags" }, ...b.tags.map((t) => el("span", { className: "tag", textContent: t }))));
    if (b.short) infoText.append(el("span", { className: "short", textContent: b.short }));
    card.append(infoText);
  } else card.append(el("span", { className: "name", textContent: b.name }));
  card.onclick = () => go({ pdf: b.key });
  const item = el("li", { className: "item" }, pick, info, star, card);
  item.dataset.key = b.key;
  item.dataset.look = looks(b, cards);
  return item;
}

function setStar(item, starred) {
  const star = item.querySelector(".star-btn");
  if (star.getAttribute("aria-pressed") === String(starred)) return;
  star.replaceChildren(icon(ICONS.star, starred));
  star.setAttribute("aria-pressed", String(starred));
}

function renderGrid(list = shown()) {
  const cards = view("cards", false);
  const empty = $("empty");
  empty.hidden = list.length > 0;
  empty.textContent = store.folders.length === 0 ? "No folders yet. Add one in Settings → Library." : inLibrary().length === 0 ? "No PDFs found. Scan the folders after adding files." : "No PDFs match.";
  const grid = $("grid");
  grid.classList.toggle("cards", cards);
  const focused = document.activeElement?.closest?.(".item");
  const focusKey = focused?.dataset.key;
  const focusClass = focusKey && [...document.activeElement.classList].find((c) => ["pick", "info-btn", "star-btn", "card"].includes(c));
  const any = ui.selected.size > 0;
  const nodes = list.map((b) => {
    let item = items.get(b.key);
    if (!item || item.dataset.look !== looks(b, cards)) {
      if (item) covers.unobserve(item.querySelector(".cover"));
      item = buildItem(b, cards);
      items.set(b.key, item);
    } else if (!item.querySelector(".cover img")) covers.observe(item.querySelector(".cover")); // tried again (a folder back)
    const on = ui.selected.has(b.key);
    item.classList.toggle("picked", on);
    item.classList.toggle("selecting", any);
    item.querySelector(".pick").checked = on;
    item.querySelector(".info-btn").setAttribute("aria-pressed", String(ui.info === b.key));
    setStar(item, b.starred);
    return item;
  });
  // Cards of PDFs that are gone (a removed folder) are let go.
  const known = new Set(store.books.map((b) => b.key));
  for (const [key, item] of items) {
    if (known.has(key)) continue;
    covers.unobserve(item.querySelector(".cover"));
    items.delete(key);
  }
  grid.replaceChildren(...nodes);
  if (focusClass) grid.querySelector(`.item[data-key="${CSS.escape(focusKey)}"] .${focusClass}`)?.focus();
}

/** Brings the checkboxes, the pill and the panel up to date with the selection, without building the grid again. */
function syncSelection() {
  const any = selectedBooks().length > 0;
  for (const item of $("grid").children) {
    const on = ui.selected.has(item.dataset.key);
    item.classList.toggle("picked", on);
    item.classList.toggle("selecting", any);
    item.querySelector(".pick").checked = on;
  }
  renderPill();
}

function syncInfo() {
  for (const item of $("grid").children) item.querySelector(".info-btn").setAttribute("aria-pressed", String(ui.info === item.dataset.key));
}

const pickRange = rangeSelector();

export function toggleStar(key) {
  const b = book(key);
  if (!b) return;
  update(key, { starred: !b.starred });
  const focusedStar = document.activeElement?.classList.contains("star-btn");
  refresh();
  if (focusedStar) $("grid").querySelector(`.item[data-key="${CSS.escape(key)}"] .star-btn`)?.focus();
}

// --- Panel (panel.js) hooks ---------------------------------------------------------------------------------------

/** The PDF in the details panel: the ⓘ's beside the covers, or the open one in the reader (when Details is on). */
export function panelState() {
  const open = readerKey();
  if (open) return view("readerPanel", false) ? { book: book(open), inReader: true } : null;
  const b = ui.info ? inLibrary().find((x) => x.key === ui.info) : null;
  if (!b) return null;
  const list = shown();
  const i = list.findIndex((x) => x.key === b.key);
  return { book: b, inReader: false, prev: i > 0 ? list[i - 1] : null, next: i >= 0 ? (list[i + 1] ?? null) : null };
}

export function closePanel() {
  if (readerKey()) setView("readerPanel", false);
  else ui.info = null;
  syncInfo();
  renderPanel();
  if (readerKey()) renderReaderBar();
}

export function showInPanel(key) {
  ui.info = key;
  syncInfo();
  renderPanel();
}

/** A sideways swipe on the panel: the next (1) or previous (-1) PDF, in the reader with its slide. */
export function swipePanel(to) {
  if (readerKey()) return turn(to);
  const s = panelState();
  const next = to === 1 ? s?.next : s?.prev;
  if (next) showInPanel(next.key);
}

// --- Kolly AI -------------------------------------------------------------------------------

/** Tells the background page which PDFs are open in the reader, else selected, for Kolly's chat: at every change, and
 *  again while there are any, so it knows this page is still here. */
const ACTIVE_MS = 2000;
let told = "[]";
function tellActive() {
  const keys = readerKey() ? [readerKey()] : selectedBooks().map((b) => b.key);
  const now = JSON.stringify(keys);
  if (!keys.length && now === told) return;
  told = now;
  call("addons.request", "local-pdfs", { type: "setActive", keys }).catch(() => {}); // a nicety: Kolly then doesn't know them
}
setInterval(tellActive, ACTIVE_MS);
// The focus goes to the search bar before a question can be asked: what's selected by then is told at once.
addEventListener("blur", tellActive);

/** Kolly is installed and set up (asked when the tab loads, and again when Settings closes); otherwise nothing about AI
 *  shows. */
let aiReady = false;

function openAi(scopes, scope) {
  openAiDialog({ scopes, scope, tags: allTags(), changed: () => (refresh(), loadIndexed().catch(() => {})) });
}

/** The toolbar's Kolly AI: the selection when there is one, else the PDFs shown; or the current folder. */
$("ai-auto").onclick = () => {
  const list = shown();
  const chosen = selectedBooks();
  const f = folder();
  const scopes = [{ id: "shown", label: `Shown in the grid (${count.format(list.length)})`, books: list }];
  if (f) {
    const inFolder = inLibrary().filter((b) => b.folder === f);
    scopes.push({ id: "folder", label: `Current folder (${count.format(inFolder.length)})`, books: inFolder });
  }
  if (chosen.length) scopes.push({ id: "selected", label: `Selected (${count.format(chosen.length)})`, books: chosen });
  openAi(scopes, chosen.length ? "selected" : "shown");
};

/** The details panel's Kolly AI for one PDF, or null while Kolly isn't ready. */
export const aiFor = (b) => (aiReady ? () => openAi([{ id: "one", label: b.name, books: [b] }], "one") : null);

// --- Edit details -------------------------------------------------------------------------------------------------

const editTags = tagInput({ id: "edit-tags", suggestions: [], onenter: () => $("edit-form").requestSubmit() });
$("edit-tags-slot").replaceWith(editTags.element);
$("edit-description-hint").textContent = `${modifierName}+Enter to save.`;
let editing = null;

const pad = (n) => String(n).padStart(2, "0");
const dateField = (ms) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
/** The picked day at the time of day it had, so changing only the day keeps the order of PDFs added that day. */
function fromDateField(value, was) {
  const [y, m, d] = value.split("-").map(Number);
  const at = new Date(was);
  return new Date(y, m - 1, d, at.getHours(), at.getMinutes(), at.getSeconds(), at.getMilliseconds()).getTime();
}

export function openEditDialog(b) {
  editing = { key: b.key, added: b.added, addedField: b.added ? dateField(b.added) : "" };
  const folderName = store.folders.find((f) => f.id === b.folder)?.name ?? "";
  $("edit-file").textContent = `File: ${folderName}/${b.path}`;
  $("edit-name").value = b.name;
  editTags.reset(b.tags, allTags());
  $("edit-short").value = b.short;
  $("edit-description").value = b.description;
  $("edit-added").value = editing.addedField;
  $("edit-error").hidden = true;
  $("edit-save").disabled = !b.name.trim();
  $("edit-dialog").showModal();
}

$("edit-name").addEventListener("input", () => ($("edit-save").disabled = !$("edit-name").value.trim()));
$("edit-description").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && modifier(e)) {
    e.preventDefault();
    $("edit-form").requestSubmit();
  }
});
$("edit-cancel").onclick = () => $("edit-dialog").close();
$("edit-form").addEventListener("submit", (e) => {
  e.preventDefault();
  if (!editing) return;
  const added = $("edit-added").value;
  try {
    saveDetails(editing.key, {
      name: $("edit-name").value,
      tags: editTags.tags,
      short: $("edit-short").value,
      description: $("edit-description").value,
      added: added && added !== editing.addedField ? fromDateField(added, editing.added || Date.now()) : undefined,
    });
  } catch (err) {
    $("edit-error").textContent = `Couldn't save. ${err.message ?? err}`;
    $("edit-error").hidden = false;
    return;
  }
  $("edit-dialog").close();
  refresh();
});
$("edit-dialog").addEventListener("close", () => (editing = null));

// --- Edit tags (the selection) ------------------------------------------------------------------------------------

const bulkAdd = tagInput({ id: "bulk-add", suggestions: [], onenter: () => $("tags-form").requestSubmit(), chipsBelow: true });
$("bulk-add-slot").replaceWith(bulkAdd.element);
$("bulk-add-chips").replaceWith(bulkAdd.chips);
let bulk = null;

function openTagsDialog() {
  const chosen = selectedBooks();
  if (!chosen.length) return;
  bulk = { keys: chosen.map((b) => b.key), remove: new Set() };
  $("tags-title").textContent = `Edit tags of ${plural(chosen.length, "PDF")}`;
  bulkAdd.reset([], allTags());
  const present = tagsOn(chosen);
  $("bulk-remove-set").hidden = present.length === 0;
  $("bulk-remove").replaceChildren(
    ...present.map(([tag, n]) => {
      const box = el("input", { type: "checkbox" });
      box.onchange = () => {
        box.checked ? bulk.remove.add(tag) : bulk.remove.delete(tag);
        syncTagsSave();
      };
      return el("li", {}, el("label", {}, box, ` ${tag} `, el("span", { className: "muted", textContent: `on ${count.format(n)} of ${count.format(chosen.length)}` })));
    }),
  );
  syncTagsSave();
  $("tags-dialog").showModal();
}

const syncTagsSave = () => ($("tags-save").disabled = !bulk || (bulkAdd.tags.length === 0 && bulk.remove.size === 0));
bulkAdd.element.addEventListener("tagschange", syncTagsSave);
$("tags-cancel").onclick = () => $("tags-dialog").close();
$("tags-form").addEventListener("submit", (e) => {
  e.preventDefault();
  if (!bulk || (bulkAdd.tags.length === 0 && bulk.remove.size === 0)) return;
  tagMany(bulk.keys, bulkAdd.tags, [...bulk.remove]);
  $("tags-dialog").close();
  refresh();
});
$("tags-dialog").addEventListener("close", () => (bulk = null));

// --- The reader as a history step ---------------------------------------------------------------------------------

const parse = (state) => {
  if (!state) return null;
  try {
    return typeof state === "string" ? JSON.parse(state) : state;
  } catch {
    return null;
  }
};

/** Goes to a place (`{ pdf, page }`, or null for the grid) as a step in the app's history; `replace` takes the
 *  current step's place (Previous/Next PDF), so Back still returns to the grid. */
export function go(state, replace = false, direction = 0) {
  call("ui.navigate", state ? JSON.stringify(state) : null, replace).catch(showError);
  show(state, direction);
}

/** The page the reader was last sent to: another one moves it, also in the PDF that's open. */
let sentTo = null;

/** The page being read takes the place of the one in the address: Back returns to it, and a link to the old one moves
 *  the reader again. */
export function placed(page) {
  sentTo = page;
  call("ui.navigate", JSON.stringify({ pdf: readerKey(), page }), true).catch(() => {}); // a nicety: reading goes on
}

/** Shows a place: the reader at a PDF, or the grid scrolled to where it was. */
function show(state, direction = 0) {
  const b = state?.pdf ? book(state.pdf) : null;
  if (b) {
    if (readerKey() === b.key && (!state.page || state.page === sentTo)) return;
    sentTo = state.page ?? null;
    if (!readerKey()) {
      ui.gridScroll = $("list").scrollTop;
      // The reader has no Filters column to hide. Only a nicety: an app that refuses (an older one, or one that read
      // this addon before "sidebar" was in addon.json) just keeps its button.
      call("ui.setSidebarButton", false).catch(() => {});
    }
    $("browse").hidden = true;
    openReader(b, state.page ?? null, direction);
    renderPanel();
    return;
  }
  if (readerKey()) {
    closeReader();
    call("ui.setSidebarButton", true).catch(() => {}); // a nicety, as above
    $("browse").hidden = false;
    refresh();
    $("list").scrollTop = ui.gridScroll;
  }
  // From the search preview's Edit details (`{ edit: <key> }`): the grid, with that PDF's details being edited.
  const editing = state?.edit ? book(state.edit) : null;
  if (editing && !$("edit-dialog").open) {
    openEditDialog(editing);
    call("ui.navigate", null, true).catch(() => {}); // the grid in its place, so Back doesn't open the dialog again
  }
}

/** The next (1) or previous (-1) PDF in the grid's order from the open one, or null. */
export function neighbour(key, to) {
  const list = shown();
  const i = list.findIndex((b) => b.key === key);
  return i >= 0 ? (list[i + to] ?? null) : null;
}

// --- Events -------------------------------------------------------------------------------------------------------

$("filter").addEventListener("input", (e) => {
  ui.text = e.target.value;
  refresh();
});
$("tag-search").addEventListener("input", (e) => {
  ui.tagSearch = e.target.value;
  renderSidebar();
});
// The sort order is remembered on this device, with the rest of the view.
$("sort").onchange = (e) => {
  ui.sort = { key: e.target.value, descending: startsDescending(e.target.value) };
  setView("sort", ui.sort);
  refresh();
};
$("direction").onclick = () => {
  ui.sort = { ...ui.sort, descending: !ui.sort.descending };
  setView("sort", ui.sort);
  refresh();
};
// Whether the last move was with the keyboard or the pointer: focus rings show only for the keyboard.
addEventListener("keydown", (e) => e.key === "Tab" && (document.documentElement.dataset.input = "keyboard"), true);
addEventListener("pointerdown", () => (document.documentElement.dataset.input = "pointer"), true);
$("view-toggle").onclick = () => {
  setView("cards", !view("cards", false));
  renderToolbar();
  renderGrid();
};
$("scan").onclick = async () => {
  showError(null);
  // With Autosync on scan ticked, a quick DriveThruRPG sync first; a failed one shows, and the scan still runs.
  await autosyncBeforeScan();
  try {
    await scan();
  } catch (e) {
    showError(e);
  }
  refresh();
  loadIndexed().catch(() => {}); // a moved PDF is known again
};
store.onProgress = () => renderToolbar();
for (const title of document.querySelectorAll(".section-title")) {
  title.onclick = () => {
    const id = title.closest(".section").dataset.section;
    const folded = view("folded", []);
    setView("folded", folded.includes(id) ? folded.filter((x) => x !== id) : [...folded, id]);
    renderSidebar();
  };
}
for (const group of document.querySelectorAll(".yes-no")) {
  for (const b of group.querySelectorAll("button")) {
    // Clicking the picked one again stops filtering on it.
    b.onclick = () => {
      if (b.getAttribute("aria-disabled") === "true") return;
      const name = group.dataset.filter;
      ui[name] = ui[name] === b.dataset.value ? null : b.dataset.value;
      refresh();
    };
  }
}

// Ctrl+A (Cmd+A on macOS) selects every PDF shown, Ctrl+D deselects them all, and Delete moves the selection to the
// trash; not while typing in a field (there Ctrl+A selects the text), in the reader, or with a dialog open.
addEventListener("keydown", (e) => {
  const dialogOpen = !!document.querySelector("dialog[open]");
  if (readerKey() || typing(e) || dialogOpen) return;
  if (e.key === "Delete" && !modifier(e) && !e.shiftKey && !e.altKey) {
    if (!selectedBooks().length) return;
    e.preventDefault();
    askTrash();
    return;
  }
  const key = e.key.toLowerCase();
  if ((key !== "a" && key !== "d") || !modifier(e) || e.shiftKey || e.altKey) return;
  e.preventDefault();
  ui.selected.clear(); // like "Select all shown": nothing stays selected out of sight
  if (key === "a") for (const b of shown()) ui.selected.add(b.key);
  syncSelection();
});
$("selection").addEventListener("keydown", (e) => {
  if (e.key === "Escape" && ui.confirmingTrash) {
    e.preventDefault(); // the details panel stays open
    ui.confirmingTrash = false;
    renderPill();
    $("selection").querySelector(".clear")?.focus();
  }
});

// The app says where the tab is (`{ state }`) when the page loads and whenever the address changes (Back, Forward).
onContext((context) => {
  const hide = context?.sidebarHidden === true;
  const changed = hide !== sidebarHidden;
  sidebarHidden = hide; // before the first render, which shows the column
  ready.then(() => {
    if (changed) {
      renderSidebar();
      measureToolbar();
    }
    show(parse(context?.state));
  });
});

async function init() {
  await useTheme();
  await load();
  const sort = view("sort", null);
  if (SORTS.includes(sort?.key)) ui.sort = { key: sort.key, descending: !!sort.descending };
  $("loading").hidden = true;
  $("toolbar").hidden = false;
  refresh();
  kollyStatus().then(
    (s) => {
      aiReady = s?.ready === true;
      searchOn = s?.search === true;
      if (aiReady) refresh();
      return loadIndexed();
    },
    () => {}, // no Kolly: no Kolly AI
  );
  // Global search finds the PDFs as they are now; not after a failed read, which would take them all out of it.
  if (!store.loadFailed && store.folders.length) publishSearch();
  // Folders added in Settings are scanned once their adding is saved, here, when the tab next loads.
  if (store.data.scanPending) {
    delete store.data.scanPending;
    save();
    scan()
      .catch(showError)
      .finally(refresh);
  }
}

const ready = init().catch(showError);
