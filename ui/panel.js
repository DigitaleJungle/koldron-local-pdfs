// The details panel, as Masters Companion's (pdf-tag-simple's summary panel): beside the covers for the PDF whose ⓘ is
// pressed, or beside the reader for the open PDF (its Details button). Resizable at its left edge (arrow keys there,
// double-click resets; remembered); ‹ › step through the grid's order; a sideways swipe does the same; switching PDFs
// fades; ✕ or Escape closes it.
import { aiFor, closePanel, go, openEditDialog, panelState, showInPanel, swipePanel, toggleStar } from "./library.js";
import { details } from "./details.js";
import { startCreating } from "./capture.js";
import { reduceMotion, swipe } from "./reader.js";
import { ICONS, icon, setView, view } from "./store.js";

const $ = (id) => document.getElementById(id);
const panel = $("panel");
const stack = $("panel-stack");
const DEFAULT_WIDTH = 340;
const MIN_WIDTH = 280;
const STEP = 20;

let shownKey = null;
let shownBook = null;
/** Whether the shown details have Kolly AI: Kolly answers after the panel may already show (a PDF opened from the
 *  start screen). */
let shownAi = false;

$("panel-close").append(icon(ICONS.x));
$("panel-edit").append(icon(ICONS.pencil));
$("panel-close").onclick = () => closePanel();

/** Shows the panel for what panelState() says, fading from one PDF to another. */
export function renderPanel() {
  const state = panelState();
  panel.hidden = !state?.book;
  if (!state?.book) {
    shownKey = shownBook = null;
    stack.replaceChildren();
    return;
  }
  applyWidth();
  $("panel-prev").hidden = $("panel-next").hidden = state.inReader;
  $("panel-prev").disabled = !state.prev;
  $("panel-next").disabled = !state.next;
  $("panel-prev").onclick = () => state.prev && showInPanel(state.prev.key);
  $("panel-next").onclick = () => state.next && showInPanel(state.next.key);
  const b = state.book;
  $("panel-edit").onclick = () => openEditDialog(b);
  $("panel-edit").setAttribute("aria-label", `Edit details of ${b.name}`);
  const same = shownKey === b.key;
  const old = [...stack.children];
  const ai = aiFor(b);
  if (same && JSON.stringify(shownBook) === JSON.stringify(b) && !!ai === shownAi && old.length) return; // nothing changed
  // Built only when shown: it reads the PDF's page count.
  // Create reads the PDF in the reader, with Koldron's homebrew form beside it in this panel's place.
  const homebrew = (kind) => {
    closePanel();
    if (!state.inReader) go({ pdf: b.key });
    startCreating(kind);
  };
  const body = details(b, { onStar: () => toggleStar(b.key), onRead: state.inReader ? null : () => go({ pdf: b.key }), onHomebrew: b.offline ? null : homebrew, onAi: ai });
  const keepScroll = same ? old.at(-1)?.scrollTop : 0;
  shownKey = b.key;
  shownBook = b;
  shownAi = !!ai;
  if (same || !old.length || reduceMotion()) {
    stack.replaceChildren(body);
    body.scrollTop = keepScroll ?? 0;
    return;
  }
  // Switching PDFs: the old details fade out, then the new ones fade in, both in the same place.
  stack.append(body);
  for (const o of old) o.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 100, fill: "forwards" }).finished.then(() => o.remove(), () => o.remove());
  body.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 150, delay: 100, fill: "backwards" });
}

// --- Width --------------------------------------------------------------------------------------------------------

// Leave the covers or the reader at least as much room as the panel's smallest width.
const clamp = (w) => Math.round(Math.min(Math.max(MIN_WIDTH, innerWidth - 2 * MIN_WIDTH), Math.max(MIN_WIDTH, w)));

function applyWidth() {
  const w = view("panelWidth", null);
  panel.style.setProperty("--width", w ? `${clamp(w)}px` : null);
}

function setWidth(w) {
  setView("panelWidth", w === null ? null : clamp(w));
  applyWidth();
}

const resizer = $("resizer");
resizer.addEventListener("pointerdown", (e) => {
  const startX = e.clientX;
  const startWidth = panel.getBoundingClientRect().width;
  resizer.setPointerCapture(e.pointerId);
  const move = (m) => {
    panel.style.setProperty("--width", `${clamp(startWidth + startX - m.clientX)}px`);
  };
  const stop = (m) => {
    resizer.removeEventListener("pointermove", move);
    resizer.removeEventListener("pointerup", stop);
    setWidth(startWidth + startX - m.clientX); // remembered once, when the drag ends
  };
  resizer.addEventListener("pointermove", move);
  resizer.addEventListener("pointerup", stop);
});
resizer.addEventListener("dblclick", () => setWidth(null));
resizer.addEventListener("keydown", (e) => {
  const by = e.key === "ArrowLeft" ? STEP : e.key === "ArrowRight" ? -STEP : 0;
  if (!by) return;
  e.preventDefault();
  setWidth((panel.getBoundingClientRect().width || DEFAULT_WIDTH) + by);
});

// Escape closes the panel, but not while a dialog (Edit details) or a list is open over it.
addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !panel.hidden && !e.defaultPrevented && !document.querySelector("dialog[open], :popover-open")) closePanel();
});

// Fingers scroll up and down; a sideways swipe goes to another PDF.
swipe(stack, (to) => swipePanel(to));
