// The Start screen's Continue reading, beside the campaigns: the last PDFs read and the bookmarked ones (as the
// Local PDF's tab's Continue reading), as covers as tall as a campaign tile (the app says how tall: `tileHeight` in the
// context), as many as fit beside each other, five at most. Hovering or focusing one shows its name and tags; a bar
// along the bottom shows how far in the page read is. Picking one opens it in the tab's reader at that page. Shown only
// once a folder is added, and unless switched off in Settings → Library; otherwise the page is 0 tall, so hidden.
import { call, onContext, useTheme } from "./koldron.js";
import { el, load, store } from "./store.js";
import { shownEntries } from "./reading.js";
import { cover } from "./pdf.js";

const $ = (id) => document.getElementById(id);
const MOST = 5;
/** Without campaigns to line up with. */
const DEFAULT_HEIGHT = 200;
/** A cover's width for its height (a page is about 3 by 4). */
const COVER_RATIO = 3 / 4;
const count = new Intl.NumberFormat();
let loaded = false;
let tileHeight = null;
let tileTop = null;

/** How many covers of `height` fit beside each other in the page's width. */
function fitting(height) {
  const gap = parseFloat(getComputedStyle($("reading")).columnGap) || 0;
  return Math.max(1, Math.min(MOST, Math.floor((document.body.clientWidth + gap) / (height * COVER_RATIO + gap))));
}

function render() {
  const on = loaded && store.folders.length > 0 && store.data.startScreen !== false;
  $("panel").hidden = !on;
  if (!on) return;
  const height = tileHeight ?? DEFAULT_HEIGHT;
  $("panel").style.setProperty("--cover-height", `${height}px`);
  const entries = shownEntries(store.data.reading, store.books).slice(0, fitting(height));
  $("reading-empty").hidden = entries.length > 0;
  $("reading").replaceChildren(
    ...entries.map(({ entry, book }) => {
      const image = el("img", { alt: "" });
      cover(book).then((src) => (image.src = src), () => image.remove()); // no cover: the name still shows
      const caption = el("span", { className: "caption" }, el("span", { className: "name", textContent: book.name }));
      if (book.tags.length) caption.append(el("span", { className: "tags", textContent: book.tags.join(" · ") }));
      const open = el("button", { type: "button", className: "reading-cover" }, image, caption);
      open.setAttribute("aria-label", `${book.name}, page ${count.format(entry.page)}`);
      if (entry.pages) open.append(el("span", { className: "read-bar", style: `--read: ${Math.min(1, entry.page / entry.pages)}` }));
      open.onclick = () => call("ui.openLibrary", JSON.stringify({ pdf: entry.key, page: entry.page })).catch(() => {});
      return el("li", {}, open);
    }),
  );
}

/** The page is as tall as what it shows (0 while hidden). */
const reportHeight = () => call("ui.setHeight", $("panel").hidden ? 0 : Math.ceil($("panel").getBoundingClientRect().height) + 4).catch(() => {});

/** The covers start where the tiles do: pushed down by what the heading leaves (never pulled up). */
function lineUp() {
  const list = $("reading");
  list.style.marginTop = "0px";
  if (tileTop === null || $("panel").hidden) return;
  list.style.marginTop = `${Math.max(0, tileTop - list.getBoundingClientRect().top)}px`;
}

function show() {
  render();
  lineUp();
  reportHeight();
}

// The tiles' height changes with the window; the covers follow.
onContext((context) => {
  const height = Number(context?.tileHeight);
  tileHeight = Number.isFinite(height) && height > 0 ? height : null;
  const top = Number(context?.tileTop);
  tileTop = context?.tileTop != null && Number.isFinite(top) ? top : null;
  show();
});

// Told straight after drawing: while the app keeps the frame 0 tall and out of sight, the browser doesn't run resize
// observers in it, so one alone would never say there's something to show. Afterwards it follows size changes, and a
// new width may fit more or fewer covers.
let lastWidth = 0;
new ResizeObserver(() => {
  if (document.body.clientWidth !== lastWidth) {
    lastWidth = document.body.clientWidth;
    render();
    lineUp();
  }
  reportHeight();
}).observe(document.body);

useTheme();
load()
  .then(() => {
    loaded = true;
    show();
  })
  .catch(() => call("ui.setHeight", 0).catch(() => {})); // nothing to show from details that can't be read
