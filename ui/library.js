// Local PDF's: the DM's own PDFs from folders on their computer, in a Library tab. Folders are added and removed,
// and backups made, in Settings → Library (settings.js); the files are never changed.
import { call, onContext, useTheme } from "./koldron.js";
import { filter, parseTags, sort } from "./data.js";
import { cover, openPdf, renderPage } from "./pdf.js";
import { el, icon, load, plural, store, update } from "./store.js";

const $ = (id) => document.getElementById(id);
const isMac = /Mac/.test(navigator.platform || navigator.userAgent);
const STAR_PATH = "M12 17.75l-6.172 3.245l1.179 -6.873l-5 -4.867l6.9 -1l3.086 -6.253l3.086 6.253l6.9 1l-5 4.867l1.179 6.873z";

const view = { folder: "", trash: false, query: "", tag: "", starred: false, sort: "name" };
let selected = new Set();
let anchor = null;

function showError(e) {
  $("error").textContent = e ? String(e.message ?? e) : "";
  $("error").hidden = !e;
}

const typing = (target) => target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

store.onError = showError;

// --- Rendering ---------------------------------------------------------------------------------------------------

function visible() {
  return sort(filter(store.books, view), view.sort);
}

function render() {
  renderFolders();
  renderToolbar();
  renderGrid();
  renderDetails();
}

function renderFolders() {
  const live = store.books.filter((b) => !b.trashed);
  const row = (id, label, count) => {
    const current = !view.trash && view.folder === id;
    const pick = el("button", { type: "button", className: "pick" }, el("span", { textContent: label }), el("span", { className: "muted", textContent: count }));
    pick.setAttribute("aria-current", String(current));
    pick.onclick = () => {
      Object.assign(view, { folder: id, trash: false });
      selected.clear();
      render();
    };
    return el("li", { className: "folder" }, pick);
  };
  const items = [row("", "All folders", live.length)];
  for (const f of store.folders) {
    const unreadable = store.scans.get(f.id) instanceof Error;
    const count = unreadable ? el("span", { className: "problem", textContent: "Can't read" }) : live.filter((b) => b.folder === f.id).length;
    const item = row(f.id, f.name, "");
    item.querySelector(".pick span:last-child").replaceChildren(count);
    items.push(item);
  }
  const trashed = store.books.filter((b) => b.trashed).length;
  const trash = el("button", { type: "button", className: "pick" }, el("span", { textContent: "Trash" }), el("span", { className: "muted", textContent: trashed }));
  trash.setAttribute("aria-current", String(view.trash));
  trash.onclick = () => {
    Object.assign(view, { trash: true, folder: "" });
    selected.clear();
    render();
  };
  items.push(el("li", { className: "folder" }, trash));
  $("folder-list").replaceChildren(...items);
}

function renderToolbar() {
  const tags = [...new Set(store.books.filter((b) => !b.trashed).flatMap((b) => b.tags))].sort((a, b) => a.localeCompare(b));
  if (view.tag && !tags.includes(view.tag)) view.tag = "";
  $("tag").replaceChildren(el("option", { value: "", textContent: "All tags" }), ...tags.map((t) => el("option", { value: t, textContent: t, selected: t === view.tag })));
  $("tag").hidden = tags.length === 0;
  const shown = visible();
  $("count").textContent = plural(shown.length, "PDF");
  $("restore-all").hidden = !view.trash || shown.length === 0;
}

const observer = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      observer.unobserve(entry.target);
      const book = store.books.find((b) => b.key === entry.target.dataset.key);
      if (book) cover(book).then((src) => entry.target.replaceChildren(el("img", { src, alt: "" })), () => {});
    }
  },
  { rootMargin: "200px" },
);

function coverBox(book) {
  const box = el("div", { className: "cover" });
  box.dataset.key = book.key;
  observer.observe(box);
  return box;
}

function renderGrid() {
  observer.disconnect();
  const shown = visible();
  const empty = $("empty");
  empty.hidden = shown.length > 0;
  empty.textContent = store.folders.length === 0 ? "No folders yet. Add one in Settings → Library." : view.trash ? "The trash is empty." : "No PDFs.";
  $("grid").replaceChildren(
    ...shown.map((book) => {
      const card = el("button", { type: "button", className: "card" }, coverBox(book), el("span", { className: "name", textContent: book.name }));
      if (book.starred) card.append(el("span", { className: "star" }, icon(STAR_PATH, true)));
      card.setAttribute("aria-pressed", String(selected.has(book.key)));
      card.dataset.key = book.key;
      card.onclick = (e) => pick(book.key, e);
      card.ondblclick = () => openReader(book);
      return el("li", {}, card);
    }),
  );
}

function pick(key, event) {
  const toggle = isMac ? event.metaKey : event.ctrlKey;
  if (event.shiftKey && anchor) {
    const keys = visible().map((b) => b.key);
    const [a, b] = [keys.indexOf(anchor), keys.indexOf(key)].sort((x, y) => x - y);
    if (a >= 0) selected = new Set(keys.slice(a, b + 1));
  } else if (toggle) {
    selected.has(key) ? selected.delete(key) : selected.add(key);
    anchor = key;
  } else {
    selected = new Set([key]);
    anchor = key;
  }
  hideTrashConfirm();
  renderGrid();
  renderDetails();
}

function renderDetails() {
  const panel = $("details");
  const chosen = store.books.filter((b) => selected.has(b.key));
  panel.hidden = chosen.length === 0;
  if (chosen.length === 1) panel.replaceChildren(single(chosen[0]));
  else if (chosen.length > 1) panel.replaceChildren(several(chosen));
}

function single(book) {
  const read = el("button", { type: "button", className: "primary", textContent: "Read" });
  read.onclick = () => openReader(book);
  const star = el("button", { type: "button", className: `icon${book.starred ? " starred" : ""}` }, icon(STAR_PATH, book.starred));
  star.setAttribute("aria-label", "Favourite");
  star.setAttribute("aria-pressed", String(book.starred));
  star.onclick = () => {
    update(book.key, { starred: !book.starred });
    renderGrid();
    renderDetails();
  };
  const trash = el("button", { type: "button", textContent: book.trashed ? "Restore" : "Move to the trash" });
  trash.onclick = () => setTrashed([book.key], !book.trashed);
  const field = (label, control) => el("label", { className: "field" }, el("span", { textContent: label }), control);
  const name = el("input", { value: book.name, maxLength: 300, required: true });
  const tags = el("input", { value: book.tags.join(", "), autocomplete: "off" });
  const short = el("input", { value: book.short, maxLength: 300 });
  const description = el("textarea", { value: book.description, rows: 6 });
  const saveButton = el("button", { type: "submit", className: "primary", textContent: "Save" });
  const form = el(
    "form",
    {},
    el("div", { className: "row" }, coverBox(book)),
    el("div", { className: "row" }, read, star, trash),
    field("Name", name),
    field("Tags", tags),
    field("Short description", short),
    field("Description", description),
    el("div", { className: "row" }, saveButton),
    facts(book),
  );
  form.onsubmit = (e) => {
    e.preventDefault();
    update(book.key, { name: name.value.trim() || book.name, tags: parseTags(tags.value), short: short.value.trim(), description: description.value.trim() });
    renderGrid();
    renderToolbar();
    if (!store.loadFailed) call("ui.notify", "Saved.").catch(() => {});
  };
  return form;
}

function facts(book) {
  const folder = store.folders.find((f) => f.id === book.folder)?.name ?? "";
  const size = new Intl.NumberFormat(undefined, { style: "unit", unit: "megabyte", maximumFractionDigits: 1 }).format(book.size / 1024 / 1024);
  const added = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(book.added);
  const pairs = [["Added", added], ["Size", size], ["File", `${folder}/${book.path}`]];
  return el("dl", { className: "facts" }, ...pairs.flatMap(([k, v]) => [el("dt", { textContent: k }), el("dd", { textContent: v })]));
}

function several(chosen) {
  const keys = chosen.map((b) => b.key);
  const tags = el("input", { autocomplete: "off", placeholder: "Tags, separated by commas" });
  const add = el("button", { type: "submit", textContent: "Add tags" });
  const form = el("form", {}, el("p", { textContent: plural(chosen.length, "PDF") + " selected" }), el("label", { className: "field" }, el("span", { textContent: "Add tags" }), tags), el("div", { className: "row" }, add));
  form.onsubmit = (e) => {
    e.preventDefault();
    const added = parseTags(tags.value);
    if (added.length === 0) return;
    for (const b of chosen) update(b.key, { tags: parseTags([...b.tags, ...added].join(",")) });
    render();
  };
  const trash = el("button", { type: "button", textContent: view.trash ? "Restore" : "Move to the trash" });
  trash.onclick = () => (view.trash ? setTrashed(keys, false) : askTrash());
  const clear = el("button", { type: "button", textContent: "Deselect all" });
  clear.onclick = () => deselect();
  return el("div", { className: "stack" }, form, el("div", { className: "row" }, trash, clear));
}

// --- Actions -----------------------------------------------------------------------------------------------------

function deselect() {
  selected.clear();
  renderGrid();
  renderDetails();
}

function setTrashed(keys, trashed) {
  for (const key of keys) update(key, { trashed });
  selected.clear();
  hideTrashConfirm();
  render();
  call("ui.notify", trashed ? `${plural(keys.length, "PDF")} moved to the trash. Restore them from Trash.` : `${plural(keys.length, "PDF")} restored.`).catch(() => {});
}

function askTrash() {
  if (selected.size === 0 || view.trash) return;
  $("trash-question").textContent = `Move ${plural(selected.size, "PDF")} to the trash?`;
  $("trash-confirm").hidden = false;
  $("trash-cancel").focus();
}

function hideTrashConfirm() {
  $("trash-confirm").hidden = true;
}

// --- Reader ------------------------------------------------------------------------------------------------------

const reader = { doc: null, book: null, zoom: 1, ratios: [], observer: null, aborts: new Map() };
const PAGE_WIDTH = 900;

async function openReader(book) {
  closeReader();
  reader.book = book;
  $("reader-title").textContent = book.name;
  $("reader-error").hidden = true;
  $("reader-page").textContent = "";
  $("pages").replaceChildren();
  $("reader").hidden = false;
  $("reader-back").focus();
  try {
    const doc = await openPdf(book);
    if (reader.book !== book) return doc.destroy();
    reader.doc = doc;
    // Every page starts with the first one's shape (measuring all would read much of a big book); each takes its own once drawn.
    const first = (await doc.getPage(1)).getViewport({ scale: 1 });
    reader.ratios = Array(doc.numPages).fill(first.height / first.width);
    layoutPages();
  } catch (e) {
    $("reader-error").textContent = `Couldn't open the PDF. ${e.message ?? e}`;
    $("reader-error").hidden = false;
  }
}

function layoutPages() {
  const pages = $("pages");
  const top = pages.scrollTop / Math.max(pages.scrollHeight, 1);
  reader.observer?.disconnect();
  reader.aborts.forEach((a) => a.abort());
  reader.aborts.clear();
  const width = Math.round(Math.min(pages.clientWidth - 32, PAGE_WIDTH) * reader.zoom);
  reader.observer = new IntersectionObserver(onPages, { root: pages, rootMargin: "100% 0px" });
  pages.replaceChildren(
    ...reader.ratios.map((ratio, i) => {
      const page = el("div", { className: "page" });
      page.style.width = `${width}px`;
      page.style.height = `${Math.round(width * ratio)}px`;
      page.dataset.number = String(i + 1);
      page.setAttribute("aria-label", `Page ${i + 1}`);
      reader.observer.observe(page);
      return page;
    }),
  );
  pages.scrollTop = top * pages.scrollHeight;
}

function onPages(entries) {
  for (const entry of entries) {
    const page = entry.target;
    const number = Number(page.dataset.number);
    if (entry.isIntersecting && !page.firstChild && !reader.aborts.has(number)) {
      const abort = new AbortController();
      reader.aborts.set(number, abort);
      renderPage(reader.doc, number, page.clientWidth, abort.signal)
        .then((canvas) => {
          reader.ratios[number - 1] = canvas.height / canvas.width;
          page.style.height = `${Math.round(page.clientWidth * reader.ratios[number - 1])}px`;
          page.replaceChildren(canvas);
        }, () => {})
        .finally(() => reader.aborts.delete(number));
    } else if (!entry.isIntersecting) {
      reader.aborts.get(number)?.abort();
      page.replaceChildren(); // far away: let the canvas go
    }
  }
  const pages = $("pages");
  const middle = pages.scrollTop + pages.clientHeight / 2;
  const current = [...pages.children].find((p) => p.offsetTop + p.offsetHeight > middle);
  if (current) $("reader-page").textContent = `${current.dataset.number} / ${reader.ratios.length}`;
}

function closeReader() {
  reader.observer?.disconnect();
  reader.aborts.forEach((a) => a.abort());
  reader.aborts.clear();
  reader.doc?.destroy();
  Object.assign(reader, { doc: null, book: null, ratios: [], observer: null });
  $("pages").replaceChildren();
  const wasOpen = !$("reader").hidden;
  $("reader").hidden = true;
  if (wasOpen) document.querySelector(".card[aria-pressed='true']")?.focus();
}

function zoom(by) {
  reader.zoom = Math.min(Math.max(reader.zoom * by, 0.5), 3);
  if (reader.doc) layoutPages();
}

// --- Events ------------------------------------------------------------------------------------------------------

$("query").oninput = (e) => ((view.query = e.target.value), renderToolbar(), renderGrid());
$("tag").onchange = (e) => ((view.tag = e.target.value), renderToolbar(), renderGrid());
$("sort").onchange = (e) => ((view.sort = e.target.value), renderGrid());
$("starred").onchange = (e) => ((view.starred = e.target.checked), renderToolbar(), renderGrid());
$("restore-all").onclick = () => setTrashed(visible().map((b) => b.key), false);
$("trash-cancel").onclick = hideTrashConfirm;
$("trash-apply").onclick = () => setTrashed([...selected], true);
$("reader-back").onclick = closeReader;
$("zoom-in").onclick = () => zoom(1.25);
$("zoom-out").onclick = () => zoom(0.8);
$("pages").addEventListener("scroll", () => onPages([]), { passive: true });
new ResizeObserver(() => reader.doc && layoutPages()).observe($("pages"));

addEventListener("keydown", (e) => {
  if (!$("reader").hidden) {
    if (e.key === "Escape") closeReader();
    return;
  }
  if (e.key === "Escape" && !$("trash-confirm").hidden) return hideTrashConfirm();
  if (typing(e.target)) return;
  const mod = isMac ? e.metaKey : e.ctrlKey;
  if (mod && e.key.toLowerCase() === "a") {
    e.preventDefault();
    selected = new Set(visible().map((b) => b.key));
    renderGrid();
    renderDetails();
  } else if (mod && e.key.toLowerCase() === "d") {
    e.preventDefault();
    deselect();
  } else if (e.key === "Delete" && !mod) {
    askTrash();
  }
});

// A link (e.g. a search result) asks to show one PDF: ?open=<folder id>/<path>.
onContext(({ open } = {}) => {
  if (!open) return;
  const show = () => {
    const book = store.books.find((b) => b.key === open);
    if (!book) return;
    Object.assign(view, { folder: "", trash: book.trashed, query: "", tag: "", starred: false });
    $("query").value = "";
    $("starred").checked = false;
    selected = new Set([book.key]);
    render();
    document.querySelector(`.card[data-key="${CSS.escape(book.key)}"]`)?.scrollIntoView({ block: "center" });
  };
  ready.then(show);
});

async function init() {
  useTheme();
  await load();
  render();
}

const ready = init();
