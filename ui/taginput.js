// The tag field of Edit details and Edit tags, as Masters Companion's TagInput (pdf-tag-simple's tag editor): tags as
// removable chips, a field, and a list of tags already in use. Typing opens the list (or ↑/↓, which move through
// it), focusing doesn't, and it closes once a tag is added; Tab takes the highlighted (or first) one and stays in
// the field (with no list, Tab moves on); a comma adds the
// highlighted one or what's typed; a click adds one; Escape closes only the list; Backspace on an empty field removes
// the last tag; ← from the empty field reaches the chips' ✕ (out of the Tab order), where ←/→ move and Delete,
// Backspace, Enter or Space removes; leaving the field adds what's typed; Enter adds what's typed, or with `onenter`
// (a dialog to save), adds it and saves.
import { addTag, suggest } from "./tags.js";
import { ICONS, el, icon } from "./store.js";

// With `chipsBelow`, the field is a plain one and the chips are apart (`chips`), for the caller to place under it.
export function tagInput({ id, suggestions, onenter, placeholder = "Add a tag", chipsBelow = false }) {
  let tags = [];
  let all = suggestions;
  let open = false;
  let highlighted = -1;
  let matches = [];

  const input = el("input", { id, type: "text", placeholder, autocomplete: "off" });
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-controls", `${id}-list`);
  const list = el("ul", { id: `${id}-list`, className: "suggestions" });
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", "Tags in use");
  // In the top layer, so a dialog or a scrolling box around it can't clip it; placed under the field.
  list.popover = "manual";
  const chips = el(chipsBelow ? "div" : "span", { className: chipsBelow ? "tag-chips below" : "tag-chips" });
  const wrap = chipsBelow ? el("div", { className: "tag-search" }, input, list) : el("div", { className: "tag-input" }, chips, input, list);

  const removeButtons = () => [...chips.querySelectorAll(".remove")];

  function renderChips() {
    chips.replaceChildren(
      ...tags.map((tag, i) => {
        const remove = el("button", { type: "button", className: "remove", tabIndex: -1 }, icon(ICONS.x));
        remove.setAttribute("aria-label", `Remove tag ${tag}`);
        remove.onclick = () => removeAt(i);
        remove.onkeydown = (e) => onChipKey(e, i);
        return el("span", { className: "chip-tag" }, el("span", { textContent: tag }), remove);
      }),
    );
  }

  function renderList() {
    matches = suggest(all, tags, input.value);
    if (highlighted >= matches.length) highlighted = -1;
    const showing = open && matches.length > 0 && wrap.isConnected;
    if (showing !== list.matches(":popover-open")) {
      showing ? list.showPopover() : list.hidePopover();
      // Followed only while open: an AI run makes a field per PDF.
      const listen = showing ? addEventListener : removeEventListener;
      listen("scroll", follow, true);
      listen("resize", follow);
    }
    input.setAttribute("aria-expanded", String(showing));
    if (showing && highlighted >= 0) input.setAttribute("aria-activedescendant", `${id}-option-${highlighted}`);
    else input.removeAttribute("aria-activedescendant");
    if (!showing) return;
    list.replaceChildren(
      ...matches.map((s, i) => {
        const li = el("li", { id: `${id}-option-${i}`, textContent: s, className: i === highlighted ? "highlighted" : "" });
        li.setAttribute("role", "option");
        li.setAttribute("aria-selected", String(i === highlighted));
        li.dataset.index = String(i);
        return li;
      }),
    );
    place();
    if (highlighted >= 0) list.children[highlighted]?.scrollIntoView({ block: "nearest" });
  }

  // On the list, not each line: a line is drawn anew whenever the highlight moves, so a press must not depend on it.
  const lineAt = (e) => e.target.closest?.("li[data-index]");
  list.addEventListener("mousedown", (e) => {
    const li = lineAt(e);
    if (!li) return;
    e.preventDefault(); // the field keeps focus (no blur), so the tag goes in
    add(matches[Number(li.dataset.index)]);
  });
  // Only a mouse that moves: a list opening under a resting one would highlight a tag nobody chose.
  list.addEventListener("mousemove", (e) => {
    if (!e.movementX && !e.movementY) return;
    const i = Number(lineAt(e)?.dataset.index ?? -1);
    if (i < 0 || i === highlighted) return;
    highlighted = i;
    renderList();
  });

  function set(next) {
    tags = next;
    renderChips();
    renderList();
    wrap.dispatchEvent(new Event("tagschange", { bubbles: true }));
  }

  function add(raw) {
    input.value = "";
    open = false;
    highlighted = -1;
    set(addTag(tags, raw ?? ""));
  }

  function removeAt(index) {
    set(tags.filter((_, i) => i !== index));
    // Focus stays on the tags: the one that took its place, else the field.
    (removeButtons()[Math.min(index, tags.length - 1)] ?? input).focus();
  }

  function onChipKey(e, index) {
    const buttons = removeButtons();
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      buttons[Math.max(0, index - 1)]?.focus();
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      (buttons[index + 1] ?? input).focus();
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      removeAt(index);
    }
    // Enter and Space press the button, which removes it.
  }

  /** Under the field, or above it when there's more room there (a page in a frame ends where the frame does). */
  function place() {
    const at = wrap.getBoundingClientRect();
    const below = innerHeight - at.bottom - 8;
    const above = at.top - 8;
    const up = list.scrollHeight > below && above > below;
    Object.assign(list.style, {
      left: `${at.left}px`,
      width: `${at.width}px`,
      top: up ? "auto" : `${at.bottom + 4}px`,
      bottom: up ? `${innerHeight - at.top + 4}px` : "auto",
      maxHeight: `min(calc(8 * var(--control-height-sm)), ${Math.max(up ? above : below, 0)}px)`,
    });
  }
  const follow = (e) => e.target !== list && showing() && place();

  const pick = () => (highlighted >= 0 ? matches[highlighted] : undefined);
  const showing = () => list.matches(":popover-open");

  input.addEventListener("keydown", (e) => {
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && matches.length) {
      e.preventDefault();
      open = true;
      if (e.key === "ArrowDown") highlighted = (highlighted + 1) % matches.length;
      else highlighted = (highlighted > 0 ? highlighted : matches.length) - 1;
      renderList();
    } else if (e.key === "Tab" && !e.shiftKey && showing()) {
      e.preventDefault(); // stays in the field for the next tag
      add(pick() ?? matches[0]);
    } else if (e.key === ",") {
      e.preventDefault();
      add(pick() ?? input.value);
    } else if (e.key === "Enter") {
      e.preventDefault(); // not the form's own submit: what's typed goes in first
      if (onenter) {
        add(input.value);
        onenter();
      } else add(pick() ?? input.value);
    } else if (e.key === "Escape" && showing()) {
      e.preventDefault(); // only the list closes, not the dialog
      e.stopPropagation();
      open = false;
      renderList();
    } else if (e.key === "Backspace" && !input.value && tags.length) {
      set(tags.slice(0, -1));
    } else if (e.key === "ArrowLeft" && !input.value && tags.length) {
      e.preventDefault();
      removeButtons().at(-1)?.focus();
    }
  });
  input.addEventListener("input", () => {
    open = !!input.value.trim();
    highlighted = -1;
    renderList();
  });
  // Leaving the field keeps what was typed as a tag, so Save doesn't lose it.
  input.addEventListener("blur", () => {
    open = false;
    if (input.value.trim()) add(input.value);
    else renderList();
  });

  return {
    element: wrap,
    chips,
    input,
    get tags() {
      return tags;
    },
    /** Starts over with these tags and suggestions. */
    reset(next, nextSuggestions = all) {
      tags = [...next];
      all = nextSuggestions;
      input.value = "";
      open = false;
      highlighted = -1;
      renderChips();
      renderList();
    },
  };
}
