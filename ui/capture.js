// Create (the details panel's menu) opens Koldron's own Homebrew form beside this tab, for a new monster, magic item,
// spell or chapter (`homebrew.openDraft`); the user picks the homebrew book in the form, which saves it there. While a form is
// open (the context's `homebrew`), the reader's bar has Select an area (drag a box on a page) and Add this page: their
// text (or Add document's, every page's) joins what was taken so far, is read as that kind (homebrew.js), and what that adds is sent into the form (`homebrew.fill`),
// which fills what's still empty and adds what's new without touching what was typed. Select a picture: the part of the page
// in a box, drawn sharp, becomes the form's picture (`homebrew.setPicture`).
import { textInBox } from "./boxtext.js";
import { KINDS, changes, parseDraft, unrecognized } from "./homebrew.js";
import { call, onContext } from "./koldron.js";
import { pageWords, regionPng } from "./pdf.js";
import { readerDoc, readerPage } from "./reader.js";
import { el } from "./store.js";

const $ = (id) => document.getElementById(id);
const pane = $("pane");
const selectButton = $("reader-select");
const pageButton = $("reader-take-page");
const documentButton = $("reader-take-document");
const pictureButton = $("reader-picture");
/** A box smaller than this (pixels) is a click, not a selection. */
const MIN_BOX = 6;

/** The kind of the form open beside the tab (`KINDS[]`), or null. */
let open = null;
/** The text taken from the PDF for that form so far, and what was read from it (sent to the form) last time. */
let taken = "";
let sent = {};
/** Said once per form: the PDF had no text for the name. */
let toldName = false;
/** How many pieces of unrecognised text were already told of (each is said once). */
let toldUnrecognized = 0;
/** Counts the forms: text read for one that closed meanwhile is dropped. */
let form = 0;
function newForm() {
  [taken, sent, toldName, toldUnrecognized] = ["", {}, false, 0];
  form++;
}
/** What a box dragged on a page takes: "text", "picture", or nothing (null). */
let selecting = null;

const notify = (message) => call("ui.notify", message).catch(() => {});

/** Opens a new form for a kind (`KINDS[].id`) beside the tab. */
export async function startCreating(id) {
  const kind = KINDS.find((k) => k.id === id);
  newForm();
  try {
    await call("homebrew.openDraft", kind.kind, {});
  } catch (e) {
    notify(`Couldn't open the homebrew form. ${e.message ?? e}`);
  }
}

/** Starts taking text or a picture with a box, or stops (null: the reader closing, Escape). */
function setSelecting(what) {
  selecting = what;
  selectButton.setAttribute("aria-pressed", String(what === "text"));
  pictureButton.setAttribute("aria-pressed", String(what === "picture"));
  pane.classList.toggle("selecting", !!what);
}

export const stopSelecting = () => setSelecting(null);

onContext((context) => {
  const kind = KINDS.find((k) => k.kind === context?.homebrew?.kind) ?? null;
  if (!kind || kind !== open) newForm(); // a form closed, or another opened
  open = kind;
  selectButton.hidden = pageButton.hidden = documentButton.hidden = pictureButton.hidden = !open;
  $("reader").classList.toggle("creating", !!open); // the bar shows only these, the pages and zoom
  if (!open) stopSelecting();
});

/** The text in a box (fractions of page `number`'s width and height). */
async function textAt(doc, number, f) {
  const { items, width, height } = await pageWords(doc, number);
  return textInBox(items, { x0: f.x0 * width, y0: f.y0 * height, x1: f.x1 * width, y1: f.y1 * height });
}

/** Adds the text in a box to the form. */
async function take(number, f) {
  const doc = readerDoc();
  if (!doc || !open) return;
  const mine = form;
  try {
    const text = await textAt(doc, number, f);
    if (form === mine) await add(text);
  } catch (e) {
    notify(`Couldn't add the text. ${e.message ?? e}`);
  }
}

/** Adds every page's text to the form. */
async function takeDocument() {
  const doc = readerDoc();
  if (!doc || !open) return;
  const mine = form;
  documentButton.disabled = true;
  try {
    const pages = [];
    for (let n = 1; n <= doc.numPages && form === mine; n++) pages.push(await textAt(doc, n, { x0: 0, y0: 0, x1: 1, y1: 1 }));
    if (form === mine) await add(pages.filter(Boolean).join("\n\n"));
  } catch (e) {
    notify(`Couldn't add the text. ${e.message ?? e}`);
  } finally {
    documentButton.disabled = false;
  }
}

/** Adds text to what was taken, and sends the form what's read from it all. */
async function add(text) {
  if (!text) return notify("No text there. A scanned page has no text to read.");
  taken = taken ? `${taken}\n\n${text}` : text;
  const draft = parseDraft(open.id, taken);
  // Only what this text adds: what the user removed from the form stays removed.
  const added = changes(draft, sent);
  if (Object.keys(added).length) await call("homebrew.fill", added);
  sent = draft;
  if (!draft.name && !toldName) {
    toldName = true;
    notify("The PDF has no text for the name (its font doesn't carry it). Type the name in the form.");
  }
  const unknown = unrecognized(open.id, taken);
  if (unknown.length > toldUnrecognized) {
    const first = unknown[toldUnrecognized];
    const more = unknown.length - toldUnrecognized - 1;
    notify(`Text not recognised, put in the Description: “${first.length > 80 ? `${first.slice(0, 79)}…` : first}”${more ? ` and ${more} more` : ""}.`);
  }
  toldUnrecognized = unknown.length;
}

/** Makes the part of page `number` in a box (fractions) the form's picture. */
async function takePicture(number, f) {
  const doc = readerDoc();
  if (!doc || !open) return;
  const mine = form;
  try {
    const picture = await regionPng(doc, number, f);
    if (form === mine) await call("homebrew.setPicture", picture);
  } catch (e) {
    notify(`Couldn't use that as the picture. ${e.message ?? e}`);
  }
}

selectButton.onclick = () => setSelecting(selecting === "text" ? null : "text");
pictureButton.onclick = () => setSelecting(selecting === "picture" ? null : "picture");
pageButton.onclick = () => take(readerPage(), { x0: 0, y0: 0, x1: 1, y1: 1 });
documentButton.onclick = takeDocument;

// Dragging a box on a page while Select an area or Select a picture is on; one box per press.
pane.addEventListener("pointerdown", (e) => {
  const sheet = selecting && e.button === 0 ? e.target.closest(".sheet") : null;
  if (!sheet) return;
  e.preventDefault();
  const start = sheet.getBoundingClientRect();
  const from = { x: e.clientX - start.left, y: e.clientY - start.top };
  const box = el("div", { className: "capture-box" });
  sheet.append(box);
  pane.setPointerCapture(e.pointerId);
  let rect = { x0: from.x, y0: from.y, x1: from.x, y1: from.y };
  const clamp = (v, max) => Math.min(max, Math.max(0, v));
  const move = (m) => {
    const r = sheet.getBoundingClientRect();
    const [x, y] = [clamp(m.clientX - r.left, r.width), clamp(m.clientY - r.top, r.height)];
    rect = { x0: Math.min(from.x, x), y0: Math.min(from.y, y), x1: Math.max(from.x, x), y1: Math.max(from.y, y) };
    Object.assign(box.style, { left: `${rect.x0}px`, top: `${rect.y0}px`, width: `${rect.x1 - rect.x0}px`, height: `${rect.y1 - rect.y0}px` });
  };
  const up = () => {
    pane.removeEventListener("pointermove", move);
    pane.removeEventListener("pointerup", up);
    pane.removeEventListener("pointercancel", up);
    const r = sheet.getBoundingClientRect();
    setTimeout(() => box.remove(), 600); // seen for a moment, then gone
    if (rect.x1 - rect.x0 < MIN_BOX || rect.y1 - rect.y0 < MIN_BOX) return;
    const what = selecting;
    stopSelecting();
    const f = { x0: rect.x0 / r.width, y0: rect.y0 / r.height, x1: rect.x1 / r.width, y1: rect.y1 / r.height };
    (what === "picture" ? takePicture : take)(Number(sheet.dataset.page) + 1, f);
  };
  pane.addEventListener("pointermove", move);
  pane.addEventListener("pointerup", up);
  pane.addEventListener("pointercancel", up);
});

addEventListener("keydown", (e) => {
  if (e.key === "Escape" && selecting && !e.defaultPrevented) stopSelecting();
});
