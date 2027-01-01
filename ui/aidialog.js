// Kolly AI, as Masters Companion's (pdf-tag-simple's): pick PDFs and what to fill in, run them through the Kolly addon
// (a few at a time), check and edit the results, then apply them. A PDF's failure stays on its card; a failure for the
// whole run (no key, a daily limit, not signed in…) stops it.
import { call } from "./koldron.js";
import { HYBRID_STEPS, METHODS, METHOD_NAMES, allowedFill, anyDetail, anything, applied, prompt, suggestion, taggingOf, wanted } from "./ai.js";
import { RunError, ask, prepare } from "./aicontent.js";
import { makeIndex } from "./makeindex.js";
import { indexed } from "./pdfindex.js";
import { tagInput } from "./taginput.js";
import { ICONS, el, icon, plural, publishSearch, setView, store, tagMany, update, view } from "./store.js";

/** Kolly's state (`{ provider, model, ready, … }`); rejects when Kolly isn't there (not installed, or turned off). */
export const kollyStatus = () => call("addons.request", "kolly-ai", { type: "status" });

const PROVIDERS = { chatgpt: "ChatGPT", gemini: "Gemini", gemini_free: "Gemini" };
const count = new Intl.NumberFormat();
const FILL = { tags: "Tags", name: "Name", short: "Short description", description: "Long description", index: "AI search index" };

const dialog = el("dialog", { className: "pdf-dialog ai-dialog" });
dialog.setAttribute("aria-labelledby", "ai-title");
document.body.append(dialog);

let scopes = [];
let retry = [];
let scopeId = "";
let allTags = [];
let onChange = () => {};
let tagging = taggingOf({});
let remembered = {};
let method = "hybrid";
let vocabulary = [];
let phase = "options";
let rows = [];
/** Each run takes the next number; Stop and closing take one too, so answers from an older run are dropped. */
let run = 0;
let runError = null;
let error = null;
let provider = "";
let timer = null;

/** AI search is on in Kolly: only then can PDFs be indexed. `inIndex`: the keys of those that are. */
let searchOn = false;
let inIndex = new Set();
/** Index again those that are (Advanced; off each time the window opens: it costs AI requests). `redone`: the keys of
 *  those done, so Retry failed doesn't do them once more. */
let again = false;
let redone = new Set();

const fill = () => ({ ...remembered.fill, index: searchOn && !!remembered.fill.index });
const onlyVocabulary = () => !!chosenPrompt()?.vocabularyOnly;
const runFill = () => allowedFill(fill(), vocabulary, onlyVocabulary());
const allScopes = () => (retry.length ? [{ id: "failed", label: `Failed last time (${count.format(retry.length)})`, books: retry }, ...scopes] : scopes);
const books = () => allScopes().find((s) => s.id === scopeId)?.books ?? [];
const wantedOf = (book, ...rest) => wanted({ ...book, indexed: inIndex.has(book.key) && (!again || redone.has(book.key)) }, ...rest);
const toDo = () => books().filter((b) => anything(wantedOf(b, runFill(), tagging.skipWithTags)));
const anyFill = () => Object.values(fill()).some(Boolean);
const remember = () => setView("ai", remembered);

/** The saved prompt the instructions are: its index, "" for none, "own" once edited away from every one. */
function promptChoice() {
  const extra = remembered.extra.trim();
  if (!extra) return "";
  const same = (p) => p.text.trim() === extra;
  // Two prompts can have the same instructions: the one picked last then.
  const picked = tagging.prompts.findIndex((p) => same(p) && p.name === remembered.prompt);
  const at = picked >= 0 ? picked : tagging.prompts.findIndex(same);
  return at >= 0 ? String(at) : "own";
}
const chosenPrompt = () => tagging.prompts[Number(promptChoice())] ?? null;

/** Opens Kolly AI for these PDFs: `scopes` `[{ id, label, books }]`, `scope` the one picked; `tags` the tags in use;
 *  `changed()` after results are applied or a PDF is indexed. */
export function openAiDialog({ scopes: list, scope, tags, changed }) {
  scopes = list;
  retry = [];
  scopeId = list.some((s) => s.id === scope) ? scope : (list[0]?.id ?? "");
  allTags = tags;
  onChange = changed;
  tagging = taggingOf(store.data);
  remembered = { fill: { tags: true, name: false, short: false, description: false }, applyNow: false, extra: "", failedTag: "AI failed", ...view("ai", {}) };
  remembered.fill = { tags: true, name: false, short: false, description: false, ...remembered.fill };
  method = tagging.method;
  vocabulary = [...(chosenPrompt()?.vocabulary ?? [])];
  phase = "options";
  rows = [];
  runError = error = null;
  searchOn = again = false;
  redone = new Set();
  buildOptions();
  dialog.showModal();
  void checkIndex();
}

/** Offers AI search index while AI search is on. */
async function checkIndex() {
  const mine = run;
  try {
    const { search } = await kollyStatus();
    const keys = search ? await indexed(store.books) : new Set();
    if (run !== mine || phase !== "options") return;
    [searchOn, inIndex] = [!!search, keys];
    renderOptionsState();
  } catch {
    // not offered; Start says what's wrong with Kolly
  }
}

dialog.addEventListener("close", () => {
  run++; // answers still on their way are dropped
  clearInterval(timer);
});

// --- The options ---------------------------------------------------------------------------------------------------

const vocabularyField = tagInput({ id: "ai-vocabulary", suggestions: [] });
vocabularyField.element.addEventListener("tagschange", () => {
  vocabulary = [...vocabularyField.tags];
  renderOptionsState();
});

let o = {};

function buildOptions() {
  const close = el("button", { type: "button", className: "btn icon-only" }, icon(ICONS.x));
  close.setAttribute("aria-label", "Close");
  close.onclick = () => dialog.close();
  const scope = el("select", { id: "ai-scope" });
  scope.onchange = () => {
    scopeId = scope.value;
    renderOptionsState();
  };
  let indexToggle;
  const toggles = Object.entries(FILL).map(([key, label]) => {
    const toggle = el("button", { type: "button", className: "chip", textContent: label });
    toggle.setAttribute("aria-pressed", String(!!remembered.fill[key]));
    if (key === "index") indexToggle = toggle;
    toggle.onclick = () => {
      remembered.fill[key] = !remembered.fill[key];
      toggle.setAttribute("aria-pressed", String(fill()[key]));
      remember();
      renderOptionsState();
    };
    return toggle;
  });
  const applyNow = el("input", { type: "checkbox", checked: remembered.applyNow });
  applyNow.onchange = () => {
    remembered.applyNow = applyNow.checked;
    remember();
  };
  const methodSelect = el("select", { id: "ai-method" }, ...METHODS.map((m) => el("option", { value: m, textContent: METHOD_NAMES[m], selected: m === method })));
  methodSelect.onchange = () => (method = methodSelect.value);
  const promptSelect = el("select", { id: "ai-prompt" });
  promptSelect.onchange = () => {
    const p = tagging.prompts[Number(promptSelect.value)];
    remembered.extra = promptSelect.value === "" ? "" : (p?.text ?? remembered.extra);
    remembered.prompt = p?.name;
    extra.value = remembered.extra;
    promptName.value = p?.name ?? "";
    vocabulary = [...(p?.vocabulary ?? [])];
    vocabularyField.reset(vocabulary, allTags);
    remember();
    renderOptionsState();
  };
  const extra = el("textarea", { id: "ai-extra", rows: 3, value: remembered.extra, placeholder: "For example: tag the setting and the level range." });
  extra.oninput = () => {
    remembered.extra = extra.value;
    remember();
    renderOptionsState();
  };
  // The save icon opens a name field under the choices; the same name updates that prompt.
  const saveOpen = el("button", { type: "button", className: "btn icon-only" }, icon(ICONS.save));
  saveOpen.setAttribute("aria-label", "Save prompt");
  saveOpen.title = "Save prompt";
  const promptName = el("input", { type: "text", placeholder: "Prompt name", value: chosenPrompt()?.name ?? "" });
  promptName.setAttribute("aria-label", "Prompt name");
  const savePrompt = el("button", { type: "button", className: "btn", textContent: "Save" });
  const nameRow = el("div", { className: "row", hidden: true }, promptName, savePrompt);
  saveOpen.onclick = () => {
    nameRow.hidden = !nameRow.hidden;
    saveOpen.setAttribute("aria-expanded", String(!nameRow.hidden));
    if (!nameRow.hidden) promptName.focus();
  };
  saveOpen.setAttribute("aria-expanded", "false");
  promptName.oninput = renderOptionsState;
  promptName.onkeydown = (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      savePrompt.click();
    }
  };
  savePrompt.onclick = () => {
    const name = promptName.value.trim();
    const text = remembered.extra.trim();
    if (!name || !text) return;
    const same = (p) => p.name.toLowerCase() === name.toLowerCase();
    // The instructions only: a prompt it updates keeps its vocabulary and its setting (edited in Settings → Library).
    const old = tagging.prompts.find(same);
    const next = { name, text, vocabulary: old?.vocabulary ?? [], vocabularyOnly: old?.vocabularyOnly ?? false };
    const saved = taggingOf(store.data);
    const prompts = saved.prompts.some(same) ? saved.prompts.map((p) => (same(p) ? next : p)) : [...saved.prompts, next];
    tagging = { ...saved, prompts };
    store.data.tagging = tagging;
    remembered.prompt = name;
    remember(); // saves the prompts too
    nameRow.hidden = true;
    saveOpen.setAttribute("aria-expanded", "false");
    saveOpen.focus();
    renderOptionsState();
  };
  vocabularyField.reset(vocabulary, allTags);
  const reset = el("button", { type: "button", className: "link", textContent: "Reset" });
  reset.onclick = () => {
    vocabulary = [...(chosenPrompt()?.vocabulary ?? [])];
    vocabularyField.reset(vocabulary, allTags);
    renderOptionsState();
  };
  const vocabularyLabel = el("label", { htmlFor: "ai-vocabulary" });
  const vocabularyBox = el("div", { className: "field" }, el("div", { className: "label-row" }, vocabularyLabel, reset), vocabularyField.element);
  const replaces = el("p", { className: "muted", textContent: "Names and descriptions replace the current ones." });
  const againBox = el("input", { type: "checkbox", checked: again });
  againBox.onchange = () => {
    again = againBox.checked;
    renderOptionsState();
  };
  const againRow = el("label", { className: "check" }, againBox, " Reindex PDFs that are already indexed");
  const summary = el("summary");
  const advanced = el(
    "details",
    { className: "advanced" },
    summary,
    el("div", { className: "advanced-body" }, el("div", { className: "field" }, el("label", { htmlFor: "ai-extra", textContent: "Instructions" }), extra), vocabularyBox, replaces, againRow),
  );
  const toDoLine = el("p", { className: "muted" });
  toDoLine.setAttribute("role", "status");
  const cancel = el("button", { type: "button", className: "btn", textContent: "Cancel" });
  cancel.onclick = () => dialog.close();
  const startButton = el("button", { type: "button", className: "btn primary" });
  startButton.onclick = start;
  const errorLine = el("p", { className: "error", hidden: true });
  errorLine.setAttribute("role", "alert");

  o = { scope, indexToggle, againRow, promptSelect, promptName, savePrompt, saveOpen, summary, vocabularyBox, vocabularyLabel, replaces, toDoLine, startButton, errorLine };
  dialog.replaceChildren(
    el(
      "div",
      { className: "ai-layout" },
      el("header", { className: "ai-header" }, el("h2", { id: "ai-title", textContent: "Kolly AI" }), close),
      el("label", { className: "field" }, el("span", { textContent: "PDFs" }), scope),
      el("fieldset", { className: "fill" }, el("legend", { textContent: "Fill in" }), ...toggles),
      el(
        "div",
        { className: "choices" },
        el("label", { className: "field" }, el("span", { textContent: "Read" }), methodSelect),
        el("div", { className: "field" }, el("label", { htmlFor: "ai-prompt", textContent: "Prompt" }), el("div", { className: "row" }, promptSelect, saveOpen)),
      ),
      nameRow,
      advanced,
      toDoLine,
      errorLine,
      el("div", { className: "ai-footer" }, el("label", { className: "check" }, applyNow, " Apply right away"), el("div", { className: "actions" }, cancel, startButton)),
    ),
  );
  renderOptionsState();
}

function renderOptionsState() {
  o.scope.replaceChildren(...allScopes().map((s) => el("option", { value: s.id, textContent: s.label, selected: s.id === scopeId })));
  const choice = promptChoice();
  o.promptSelect.replaceChildren(
    el("option", { value: "", textContent: "None" }),
    ...tagging.prompts.map((p, i) => el("option", { value: String(i), textContent: p.name })),
    ...(choice === "own" ? [el("option", { value: "own", textContent: "Own instructions" })] : []),
  );
  o.promptSelect.value = choice;
  o.saveOpen.disabled = !remembered.extra.trim();
  o.savePrompt.disabled = !o.promptName.value.trim() || !remembered.extra.trim();
  o.indexToggle.hidden = !searchOn;
  const f = fill();
  o.againRow.hidden = !f.index;
  const notes = [choice === "own" ? "Instructions" : "", f.tags && vocabulary.length ? `Tags (${count.format(vocabulary.length)})` : "", f.index && again ? "Reindex" : ""].filter(Boolean);
  o.summary.textContent = `Advanced${notes.length ? ` · ${notes.join(" · ")}` : ""}`;
  o.vocabularyBox.hidden = !f.tags;
  o.vocabularyLabel.textContent = onlyVocabulary() ? "Allowed tags" : "Preferred tags";
  o.replaces.hidden = !(f.name || f.short || f.description);
  const n = anyFill() ? toDo().length : 0;
  const skipped = anyFill() ? books().length - n : 0;
  const noTags = f.tags && !runFill().tags;
  o.toDoLine.hidden = !skipped && !noTags;
  o.toDoLine.textContent = noTags ? "No tags: only the vocabulary's are allowed, and it's empty" : `${count.format(skipped)} skipped: they already have ${[f.tags && "enough tags", f.index && "an AI search index"].filter(Boolean).join(" and ")}`;
  o.startButton.textContent = `Start · ${count.format(n)}`;
  o.startButton.disabled = !n;
  o.errorLine.textContent = error ?? "";
  o.errorLine.hidden = !error;
}

// --- The run ---------------------------------------------------------------------------------------------------------

let r = {};

function buildRun() {
  const bar = el("progress", { max: rows.length, value: 0 });
  const progressText = el("span");
  progressText.setAttribute("role", "status");
  const runErrorLine = el("p", { className: "error", hidden: true });
  runErrorLine.setAttribute("role", "alert");
  const list = el("ul", { className: "ai-results" }, ...rows.map((row) => row.element));
  const doneLine = el("p", { className: "muted" });
  doneLine.setAttribute("role", "status");
  const failedCount = el("h3");
  const failedTag = el("input", { id: "ai-failed-tag", type: "text", autocomplete: "off", value: remembered.failedTag });
  failedTag.oninput = () => {
    remembered.failedTag = failedTag.value;
    remember();
    renderRun();
  };
  const failedBox = el(
    "div",
    { className: "ai-failed" },
    failedCount,
    el("label", { className: "field" }, el("span", { textContent: "Tag failed" }), failedTag),
  );
  const retryButton = el("button", { type: "button", className: "btn" });
  retryButton.onclick = retryFailed;
  const errorLine = el("p", { className: "error", hidden: true });
  errorLine.setAttribute("role", "alert");
  const stop = el("button", { type: "button", className: "btn", textContent: "Stop" });
  stop.onclick = halt;
  const close = el("button", { type: "button", className: "btn", textContent: "Close" });
  close.onclick = () => dialog.close();
  const applyAllButton = el("button", { type: "button", className: "btn primary" });
  applyAllButton.onclick = applyAll;
  r = { bar, progressText, runErrorLine, doneLine, failedBox, failedCount, retryButton, failedTag, errorLine, stop, close, applyAllButton };
  dialog.replaceChildren(
    el(
      "div",
      { className: "ai-layout" },
      el("h2", { id: "ai-title", textContent: "Kolly AI" }),
      el("div", { className: "ai-progress" }, bar, progressText),
      runErrorLine,
      list,
      doneLine,
      failedBox,
      errorLine,
      el("div", { className: "actions" }, stop, close, retryButton, applyAllButton),
    ),
  );
  renderRun();
}

function renderRun() {
  const finished = rows.filter((x) => x.status !== "waiting" && x.status !== "working").length;
  r.bar.value = finished;
  r.progressText.textContent = `${count.format(finished)} of ${count.format(rows.length)}`;
  r.runErrorLine.textContent = runError ?? "";
  r.runErrorLine.hidden = !runError;
  const done = phase === "done";
  const failed = rows.filter((x) => x.status === "failed");
  const pending = rows.filter((x) => x.status === "done" && x.result && !x.applied).length;
  const saved = rows.filter((x) => x.applied).length;
  r.doneLine.hidden = !saved || !done || !remembered.applyNow;
  r.doneLine.textContent = `${plural(saved, "PDF")} saved as the results came in.`;
  r.failedBox.hidden = !done || !failed.length;
  r.failedCount.textContent = `${plural(failed.length, "PDF")} failed`;
  r.retryButton.hidden = !done || !failed.length;
  r.retryButton.textContent = pending ? "Apply & retry failed" : "Retry failed";
  const tagging = failed.length > 0 && !!r.failedTag.value.trim();
  r.applyAllButton.textContent = tagging ? (pending ? "Apply & tag failed" : "Tag failed") : "Apply all";
  r.errorLine.textContent = error ?? "";
  r.errorLine.hidden = !error;
  r.stop.hidden = done;
  r.close.hidden = !done;
  r.applyAllButton.hidden = !done || !(pending || tagging);
  for (const row of rows) row.render();
}

const since = (started) => {
  const s = Math.max(0, Math.floor((Date.now() - started) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

function stepText(stage) {
  switch (stage?.step) {
    case "text":
      return "Reading the PDF's text";
    case "pages":
      return `Rendering pages (${count.format(stage.done)} of ${count.format(stage.total)})`;
    case "reading":
      return `Reading pages ${count.format(stage.from)}–${count.format(stage.to)} of ${count.format(stage.total)}`;
    case "index":
      return `Indexing pages ${count.format(stage.from)}–${count.format(stage.to)} of ${count.format(stage.total)}`;
    case "file":
      return "Reading the PDF file";
    case "asking": {
      const ai = PROVIDERS[provider] ?? "the AI";
      return stage.textPages ? `${ai} is writing out ${plural(stage.textPages, "page")}: this can take minutes` : `Waiting for ${ai}'s answer`;
    }
    default:
      return "Starting";
  }
}

let ids = 0;

/** One PDF's card: its state, and its suggestions to edit once they're in. */
function makeRow(book) {
  const row = { book, status: "waiting", started: 0, stage: null, result: null, made: null, error: "", applied: false };
  const state = el("span", { className: "muted" });
  const ok = el("span", { className: "ok", textContent: "✓ Saved", hidden: true });
  const tags = tagInput({ id: `ai-tags-${++ids}`, suggestions: allTags });
  const name = el("input", { type: "text" });
  const short = el("input", { type: "text" });
  const description = el("textarea", { rows: 4 });
  const labelled = (text, input) => el("label", { className: "field" }, el("span", { textContent: text }), input);
  const nameField = labelled("Name", name);
  const shortField = labelled("Short description", short);
  const descriptionField = labelled("Long description", description);
  const suggestionBox = el("fieldset", { className: "ai-suggestion", hidden: true }, tags.element, nameField, shortField, descriptionField);
  row.element = el("li", {}, el("div", { className: "ai-head" }, el("span", { className: "ai-name", textContent: book.name }), ok), state, suggestionBox);
  row.edited = () => ({ tags: tags.tags, name: name.value, short: short.value, description: description.value });
  row.fill = (result) => {
    tags.reset(result.tags, allTags);
    name.value = result.name ?? "";
    short.value = result.short ?? "";
    description.value = result.description ?? "";
    // Hovering shows what it replaces.
    name.title = `Replaces: ${book.name}`;
    short.title = book.short ? `Replaces: ${book.short}` : "";
    description.title = book.description ? `Replaces: ${book.description}` : "";
  };
  row.render = () => {
    row.element.classList.toggle("applied", row.applied);
    ok.hidden = !row.applied;
    const res = row.result;
    const nothing = res && !res.tags.length && res.name === null && res.short === null && res.description === null;
    state.className = row.status === "failed" ? "error" : "muted";
    state.textContent = {
      waiting: "Waiting",
      working: `${stepText(row.stage)}… ${since(row.started)}`,
      stopped: "Not done: stopped",
      skipped: "Skipped: it has enough tags",
      failed: `Failed: ${row.error}`,
      done: nothing ? "Nothing to add: no tag from the vocabulary fits." : "",
    }[row.status];
    if (row.made) state.textContent = [row.made, state.textContent].filter(Boolean).join(" ");
    state.hidden = !state.textContent;
    suggestionBox.hidden = row.status !== "done" || !res || nothing;
    suggestionBox.disabled = row.applied;
    if (res) {
      tags.element.hidden = !res.tags.length;
      nameField.hidden = res.name === null;
      shortField.hidden = res.short === null;
      descriptionField.hidden = res.description === null;
    }
  };
  return row;
}

/** Stops at once: what isn't finished is marked so, and the results so far can be applied. */
function halt() {
  run++;
  for (const row of rows) if (row.status === "waiting" || row.status === "working") row.status = "stopped";
  finish();
}

function finish() {
  phase = "done";
  clearInterval(timer);
  renderRun();
  r.close.focus();
}

async function start() {
  error = null;
  const mine = ++run; // before the wait: closing the dialog or a second click ends this start
  let kolly;
  try {
    kolly = await kollyStatus();
  } catch (e) {
    if (run !== mine) return;
    error = `Kolly didn't answer. ${e.message ?? e}`;
    return renderOptionsState();
  }
  if (run !== mine) return;
  provider = kolly.provider;
  rows = toDo().map(makeRow);
  phase = "running";
  runError = null;
  buildRun();
  r.stop.focus();
  timer = setInterval(() => run === mine && phase === "running" && rows.forEach((x) => x.status === "working" && x.render()), 1000);
  const settings = { fill: runFill(), method, vocabulary: [...vocabulary], onlyVocabulary: onlyVocabulary(), extra: remembered.extra, applyNow: remembered.applyNow, tagging, inUse: allTags, words: kolly.vocabulary ?? [] };
  // The Gemini free tier takes one PDF at a time; the others a few at once.
  const together = provider === "gemini_free" ? 1 : 4;
  let next = 0;
  const worker = async () => {
    while (run === mine && next < rows.length) {
      const row = rows[next++];
      row.status = "working";
      row.started = Date.now();
      renderRun();
      await doOne(row, settings, mine);
      if (run !== mine) return;
      if (settings.applyNow && row.result) apply(row), onChange();
      renderRun();
    }
  };
  await Promise.all(Array.from({ length: Math.min(together, rows.length) }, worker));
  if (run === mine) finish();
}

/** Runs one PDF; a failure for the whole run halts it. */
async function doOne(row, s, mine) {
  const { book } = row;
  const want = wantedOf(book, s.fill, s.tagging.skipWithTags);
  if (!anything(want)) return void (row.status = "skipped");
  const failed = (e) => {
    row.status = "failed";
    row.error = String(e?.message ?? e);
  };
  const report = (stage) => ((row.stage = stage), row.render());
  const stop = (e) => {
    runError = `Kolly AI stopped. ${e.message}`;
    failed(e);
    halt();
  };
  // First: the index is kept by itself, whatever happens to the rest, and tagging can use the text it read.
  if (want.index) {
    try {
      const made = await makeIndex(book, s.words, report, () => run !== mine, again);
      if (made) publishSearch(), onChange(); // also when the run was stopped just now: they're kept
      if (run !== mine || !made) return;
      inIndex.add(book.key);
      redone.add(book.key);
      row.made = `Indexed: ${plural(made.entries, "entry", "entries")}, ${plural(made.requests, "AI request")}, ${since(row.started)}.`;
    } catch (e) {
      if (run !== mine) return;
      return e instanceof RunError ? stop(e) : failed(e);
    }
    if (!anyDetail(want)) return void (row.status = "done");
  }
  const hybrid = s.method === "hybrid";
  // Hybrid: a step that fails for this PDF (too little text, a file too large or refused, an answer that can't be
  // read) hands over to the next; the last one's failure is the PDF's.
  let failure;
  for (const step of hybrid ? HYBRID_STEPS : [s.method]) {
    try {
      const content = await prepare(step, book, report, () => run !== mine, hybrid);
      if (run !== mine) return;
      const result = async (textPages) => {
        row.stage = { step: "asking", textPages };
        row.render();
        const text = prompt({ fileName: book.path.split("/").pop(), vocabulary: s.vocabulary, onlyVocabulary: s.onlyVocabulary, maxTags: s.tagging.maxTags, note: content.note, want, extra: s.extra, textPages });
        const answer = await ask(text, content.parts);
        return suggestion(textPages ? await content.keep(answer) : answer, want, { vocabulary: s.vocabulary, inUse: s.inUse, onlyVocabulary: s.onlyVocabulary, maxTags: s.tagging.maxTags });
      };
      // Writing out the text may be too much for one answer, or refused: then once more without it.
      const found = await result(content.textPages).catch((e) => {
        if (!content.textPages || e instanceof RunError || run !== mine) throw e;
        return result(0);
      });
      if (run !== mine) return;
      row.result = found;
      row.status = "done";
      row.fill(row.result);
      return;
    } catch (e) {
      if (run !== mine) return;
      if (e instanceof RunError) return stop(e);
      failure = e;
    }
  }
  failed(failure);
}

/** Saves one result onto the PDF as it is now. */
function apply(row) {
  const current = store.books.find((b) => b.key === row.book.key);
  if (!current || !row.result || row.applied || row.status !== "done") return;
  update(current.key, applied(current, row.result, row.edited()));
  row.applied = true;
}

function applyDone() {
  rows.forEach(apply);
  onChange();
}

/** Applies the successful results, tags the failed PDFs (to find them later) when there's a tag, and closes. */
function applyAll() {
  applyDone();
  const tag = remembered.failedTag.trim();
  const failed = rows.filter((x) => x.status === "failed").map((x) => x.book.key);
  if (tag && failed.length) {
    tagMany(failed, [tag], []);
    onChange();
  }
  dialog.close();
}

/** Applies the successful results, then back to the options for the failed PDFs. */
function retryFailed() {
  applyDone();
  retry = rows.filter((x) => x.status === "failed").map((x) => x.book);
  scopeId = "failed";
  rows = [];
  phase = "options";
  buildOptions();
  o.scope.focus();
}
