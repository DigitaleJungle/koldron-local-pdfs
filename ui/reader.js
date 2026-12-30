// The reader, as Masters Companion's: the name and page ("Page 12 of 300", the page a third of the way down), zoom −/+
// in 10% steps from 50 to 200% (Ctrl + wheel and pinch too, keeping what's under the pointer in place), Previous/Next
// PDF in the grid's order sliding in from that side, swiping when the page fits the width (else it pans), pages
// rendered as they come near (two screens ahead) and again, sharp, once zooming stops, the cover as page 1 until it's
// in. Rendered pages and page sizes are cached (pdf.js).
import { cachedSizes, cover, measureSizes, openPdf, pageImage } from "./pdf.js";
import { book, go, neighbour, placed, snapshot, toggleStar } from "./library.js";
import { renderPanel } from "./panel.js";
import { stopSelecting } from "./capture.js";
import { ICONS, icon, readingAt, setBookmark, setView, store, view } from "./store.js";

const $ = (id) => document.getElementById(id);
const pane = $("pane");
const count = new Intl.NumberFormat();
const percent = new Intl.NumberFormat(undefined, { style: "percent" });
const MIN_ZOOM = 50;
const MAX_ZOOM = 200;
const ZOOM_STEP = 10;
const SWIPE_DISTANCE = 60;
export const reduceMotion = () => document.documentElement.dataset.motion === "reduce"; // set by theme.js

const R = {
  key: null,
  book: null,
  doc: null,
  aspects: null,
  zoom: 100,
  page: 1,
  /** Blob URLs of the pages near the view; pages further away are let go, so a long book doesn't fill memory. */
  srcs: new Map(),
  failed: new Set(),
  /** Pages near the view, each with its latest render request; an answer to an older request is dropped. */
  requests: new Map(),
  lastRequest: 0,
  coverSrc: null,
  observer: null,
  abort: null,
  pageTimer: 0,
  zoomTimer: 0,
  fits: true,
};

export const readerKey = () => R.key;
/** The open PDF (pdf.js's document) and the page in view, for taking text into a homebrew form (capture.js). */
export const readerDoc = () => R.doc;
export const readerPage = () => R.page;

const sheet = (index) => pane.querySelector(`[data-page="${index}"]`);

export function renderReaderBar() {
  const b = book(R.key);
  if (!b) return;
  $("reader-title").textContent = b.name;
  $("reader-page").textContent = R.aspects ? `Page ${count.format(R.page)} of ${count.format(R.aspects.length)}` : "";
  const star = $("reader-star");
  star.replaceChildren(icon(ICONS.star, b.starred));
  star.setAttribute("aria-pressed", String(b.starred));
  const marked = store.data.reading.some((e) => e.key === R.key && e.bookmarked);
  const mark = $("reader-bookmark");
  mark.replaceChildren(icon(ICONS.bookmark, marked));
  mark.setAttribute("aria-pressed", String(marked));
  mark.setAttribute("aria-label", marked ? "Remove the bookmark" : "Bookmark this reading session");
  $("reader-details").setAttribute("aria-pressed", String(view("readerPanel", false)));
  $("reader-prev").disabled = !neighbour(R.key, -1);
  $("reader-next").disabled = !neighbour(R.key, 1);
  $("zoom").textContent = percent.format(R.zoom / 100);
  $("zoom-out").disabled = R.zoom <= MIN_ZOOM;
  $("zoom-in").disabled = R.zoom >= MAX_ZOOM;
}

function status(text, error = false) {
  const p = document.createElement("p");
  p.className = error ? "error" : "muted";
  p.setAttribute("role", error ? "alert" : "status");
  p.textContent = text;
  pane.replaceChildren(p);
}

/** Opens a PDF at a page (from 1); `direction`: 1 slides it in from the right (next), -1 from the left, 0 none. */
export async function openReader(b, startPage, direction) {
  closeReader();
  Object.assign(R, { key: b.key, book: b, page: startPage ?? 1, abort: new AbortController() });
  const { signal } = R.abort;
  $("reader").hidden = false;
  renderReaderBar();
  status("Loading…");
  cover(b).then(
    (src) => {
      if (R.key !== b.key) return;
      R.coverSrc = src;
      if (sheet(0)) setSheet(0);
    },
    () => {},
  );
  let doc;
  let aspects;
  try {
    if (b.offline) throw new Error("Its folder can't be read.");
    doc = await openPdf(b);
    if (signal.aborted) return doc.destroy();
    aspects = await cachedSizes(b);
    if (!aspects || aspects.length !== doc.numPages) {
      // Every page starts with the first one's shape; all are measured meanwhile (and cached).
      const first = (await doc.getPage(1)).getViewport({ scale: 1 });
      aspects = Array(doc.numPages).fill(first.height / first.width);
      measureSizes(doc, b, signal).then((sizes) => sizes && !signal.aborted && reshape(sizes), () => {});
    }
    if (signal.aborted) return doc.destroy();
  } catch (e) {
    doc?.destroy();
    if (signal.aborted) return;
    status(`Couldn't do that. ${e.message ?? e}`, true);
    return;
  }
  R.doc = doc;
  R.aspects = aspects;
  buildPages(direction);
  renderReaderBar();
}

function buildPages(direction) {
  const list = document.createElement("ol");
  list.className = "pages";
  list.style.setProperty("--zoom", R.zoom / 100);
  R.aspects.forEach((aspect, index) => {
    const li = document.createElement("li");
    li.className = "sheet";
    li.dataset.page = index;
    li.style.aspectRatio = `1 / ${aspect}`;
    li.setAttribute("aria-label", `Page ${index + 1}`);
    list.append(li);
  });
  pane.replaceChildren(list);
  pane.scrollTo(0, 0);
  setSheet(0);
  R.observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const index = Number(entry.target.dataset.page);
        if (!entry.isIntersecting) unload(index);
        else if (!R.requests.has(index)) load(index);
      }
    },
    // Start two screens ahead, so pages are usually in before they're scrolled to.
    { root: pane, rootMargin: "200% 0px" },
  );
  for (const li of list.children) R.observer.observe(li);
  const to = R.page;
  if (to > 1) sheet(to - 1)?.scrollIntoView({ block: "start" });
  reportPage();
  // The next or previous PDF slides in from its side; one opened from the covers just shows.
  if (direction && !reduceMotion()) {
    pane.style.overflowX = "hidden";
    list
      .animate([{ transform: `translateX(${(direction * pane.clientWidth) / 2}px)`, opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 250, easing: "cubic-bezier(0.33, 1, 0.68, 1)" })
      .finished.finally(() => {
        pane.style.overflowX = "";
        requestAnimationFrame(measureFits);
      });
  } else measureFits();
}

/** The measured page shapes, keeping the page in view where it is. */
function reshape(sizes) {
  const anchor = pageNear(pane.getBoundingClientRect().top + 1);
  const before = anchor?.getBoundingClientRect().top;
  R.aspects = sizes;
  sizes.forEach((aspect, i) => {
    const li = sheet(i);
    if (li) li.style.aspectRatio = `1 / ${aspect}`;
  });
  if (anchor) pane.scrollTop += anchor.getBoundingClientRect().top - before;
}

function setSheet(index) {
  const li = sheet(index);
  if (!li) return;
  const src = R.srcs.get(index);
  if (src || (index === 0 && R.coverSrc)) {
    const img = document.createElement("img");
    img.src = src ?? R.coverSrc;
    img.alt = `Page ${index + 1}`;
    img.draggable = false; // a box dragged on the page (capture.js) must not drag the image
    li.replaceChildren(img);
  } else if (R.failed.has(index)) {
    const span = document.createElement("span");
    span.className = "error";
    span.textContent = "Couldn't show this page.";
    li.replaceChildren(span);
  } else li.replaceChildren();
}

/** Renders a page at the size it shows; the old image stays until the new one is in. */
function load(index) {
  const li = sheet(index);
  if (!li || !R.doc) return;
  const request = ++R.lastRequest;
  R.requests.set(index, request);
  const current = () => R.requests.get(index) === request;
  pageImage(R.doc, R.book, index + 1, Math.ceil(li.clientWidth * (devicePixelRatio || 1)), current).then(
    (src) => {
      if (!src) return;
      if (!current()) return URL.revokeObjectURL(src);
      const old = R.srcs.get(index);
      if (old) URL.revokeObjectURL(old);
      R.srcs.set(index, src);
      R.failed.delete(index);
      setSheet(index);
    },
    () => {
      if (!current()) return;
      R.failed.add(index);
      setSheet(index);
    },
  );
}

function unload(index) {
  R.requests.delete(index);
  const src = R.srcs.get(index);
  if (src) URL.revokeObjectURL(src);
  R.srcs.delete(index);
  setSheet(index);
}

export function closeReader() {
  stopSelecting();
  R.abort?.abort();
  R.observer?.disconnect();
  clearTimeout(R.pageTimer);
  clearTimeout(R.zoomTimer);
  for (const src of R.srcs.values()) URL.revokeObjectURL(src);
  R.srcs.clear();
  R.requests.clear();
  R.failed.clear();
  R.doc?.destroy();
  Object.assign(R, { key: null, book: null, doc: null, aspects: null, observer: null, coverSrc: null, page: 1 });
  pane.replaceChildren();
  $("reader").hidden = true;
}

// --- The page in view ---------------------------------------------------------------------------------------------

/** The page under a point on screen, or the nearest one. Pages stack top to bottom, so a binary search finds it. */
function pageNear(y) {
  const sheets = pane.querySelectorAll("[data-page]");
  if (!sheets.length) return undefined;
  let [lo, hi] = [0, sheets.length - 1];
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (y < sheets[mid].getBoundingClientRect().bottom) hi = mid;
    else lo = mid + 1;
  }
  return sheets[lo];
}

// The page a third of the way down: shown in the toolbar, and noted for Continue reading once it settles.
pane.addEventListener("scroll", () => {
  if (!R.aspects) return;
  const at = pane.getBoundingClientRect();
  const li = pageNear(at.top + at.height / 3);
  const page = li ? Number(li.dataset.page) + 1 : 1;
  if (page === R.page) return;
  R.page = page;
  $("reader-page").textContent = `Page ${count.format(page)} of ${count.format(R.aspects.length)}`;
  reportPage();
});

function reportPage() {
  clearTimeout(R.pageTimer);
  const { key, page } = R;
  R.pageTimer = setTimeout(() => {
    if (R.key !== key) return;
    readingAt(key, page, snapshot(), R.aspects?.length);
    placed(page);
    renderReaderBar();
  }, 800);
}

// --- Zoom ---------------------------------------------------------------------------------------------------------

/** Zooms, keeping what's under the point (the pane's centre by default) where it is on screen. */
function setZoom(value, x, y) {
  const next = Math.round(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value)));
  const list = pane.querySelector(".pages");
  if (!list || next === R.zoom) return;
  const area = pane.getBoundingClientRect();
  x ??= area.left + area.width / 2;
  y ??= area.top + area.height / 2;
  const ref = pageNear(y);
  const before = ref?.getBoundingClientRect();
  const scale = next / R.zoom;
  R.zoom = next;
  list.style.setProperty("--zoom", next / 100);
  renderReaderBar();
  if (ref && before) {
    const after = ref.getBoundingClientRect();
    pane.scrollLeft += after.left - (x - (x - before.left) * scale);
    pane.scrollTop += after.top - (y - (y - before.top) * scale);
  }
  measureFits();
  // Rendered again, sharp at the new size, once the zoom stops changing (a pinch doesn't render every step).
  clearTimeout(R.zoomTimer);
  R.zoomTimer = setTimeout(() => [...R.requests.keys()].forEach(load), 250);
}

$("zoom-in").onclick = () => setZoom(R.zoom + ZOOM_STEP);
$("zoom-out").onclick = () => setZoom(R.zoom - ZOOM_STEP);

/** The pages fit the width: a sideways swipe then changes PDF, else it pans the zoomed page. */
function measureFits() {
  R.fits = pane.scrollWidth <= pane.clientWidth;
  pane.style.touchAction = R.fits ? "pan-y" : "pan-x pan-y";
}
new ResizeObserver(() => R.aspects && measureFits()).observe(pane);

// Listened to here, not passively: a pinch must not also scroll. A touchpad pinch arrives as Ctrl + wheel.
pane.addEventListener(
  "wheel",
  (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    setZoom(R.zoom * Math.exp(-e.deltaY / 200), e.clientX, e.clientY);
  },
  { passive: false },
);

let pinch = null;
const distance = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
pane.addEventListener("touchstart", (e) => {
  if (e.touches.length === 2) pinch = { distance: distance(e.touches[0], e.touches[1]), zoom: R.zoom };
}, { passive: true });
pane.addEventListener(
  "touchmove",
  (e) => {
    if (e.touches.length !== 2 || !pinch) return;
    e.preventDefault();
    const [a, b] = [e.touches[0], e.touches[1]];
    setZoom((pinch.zoom * distance(a, b)) / pinch.distance, (a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2);
  },
  { passive: false },
);
const endPinch = (e) => e.touches.length < 2 && (pinch = null);
pane.addEventListener("touchend", endPinch);
pane.addEventListener("touchcancel", endPinch);

// --- Turning to another PDF ---------------------------------------------------------------------------------------

/** The next (1) or previous (-1) PDF in the grid's order, sliding in; it takes the open one's place in history. */
export function turn(to) {
  const next = R.key && neighbour(R.key, to);
  if (next) go({ pdf: next.key }, true, to);
}

$("reader-prev").onclick = () => turn(-1);
$("reader-next").onclick = () => turn(1);
$("reader-star").onclick = () => R.key && toggleStar(R.key);
$("reader-bookmark").onclick = () => {
  if (!R.key) return;
  const marked = store.data.reading.some((e) => e.key === R.key && e.bookmarked);
  setBookmark(R.key, !marked, R.page, snapshot());
  renderReaderBar();
};
$("reader-details").onclick = () => {
  setView("readerPanel", !view("readerPanel", false));
  renderReaderBar();
  renderPanel();
};

/** Which way a finger moved: 1 to the left (forward), -1 to the right, 0 not a swipe (too short, or mostly vertical). */
export function swipeDirection(dx, dy) {
  if (Math.abs(dx) <= SWIPE_DISTANCE || Math.abs(dx) <= Math.abs(dy) * 1.5) return 0;
  return dx < 0 ? 1 : -1;
}

/** A one-finger sideways swipe on `node` calls `onswipe` with its direction; `armed()` can rule it out. */
export function swipe(node, onswipe, armed = () => true) {
  let start = null;
  node.addEventListener("touchstart", (e) => (start = e.touches.length === 1 && armed() ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null), { passive: true });
  const up = (e) => {
    if (start && e.type === "touchend" && e.touches.length === 0) {
      const to = swipeDirection(e.changedTouches[0].clientX - start.x, e.changedTouches[0].clientY - start.y);
      if (to) onswipe(to);
    }
    if (e.touches.length === 0) start = null;
  };
  node.addEventListener("touchend", up, { passive: true });
  node.addEventListener("touchcancel", up, { passive: true });
}

swipe(pane, turn, () => R.fits);
