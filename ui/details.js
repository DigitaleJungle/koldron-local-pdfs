// A PDF's details as the info panel shows them: its cover with the favourite star, Read / Edit details (and Create, a
// menu of homebrew to make, where it's offered), its name, tags, short description, description, and facts (added,
// pages, size, and the file, whose path shows it in its folder). Used by the tab's info panel (panel.js) and the search
// preview (preview.js), each with its own actions.
import { KINDS } from "./homebrew.js";
import { pageCount, revealPdf, cover } from "./pdf.js";
import { ICONS, el, icon, store, unit } from "./store.js";

const count = new Intl.NumberFormat();
const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const size = (bytes) => (bytes < 1024 * 1024 ? unit(bytes / 1024, "kilobyte") : unit(bytes / 1024 / 1024, "megabyte"));

/** Create: a button opening a menu of what can be made, under it (the homebrew book is picked in the form). */
function createMenu(onPick) {
  const button = el("button", { type: "button", className: "btn create" }, "Create", icon(ICONS.chevronDown));
  button.setAttribute("aria-haspopup", "menu");
  const menu = el("ul", { className: "create-menu", popover: "auto" });
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", "Create");
  const items = KINDS.map((kind) => {
    const item = el("button", { type: "button", className: "row", textContent: kind.label });
    item.setAttribute("role", "menuitem");
    item.onclick = () => {
      menu.hidePopover();
      onPick(kind.id);
    };
    return el("li", { role: "none" }, item);
  });
  menu.append(...items);
  button.popoverTargetElement = menu;
  menu.addEventListener("toggle", (e) => {
    button.setAttribute("aria-expanded", String(e.newState === "open"));
    if (e.newState !== "open") return;
    const at = button.getBoundingClientRect();
    menu.style.top = `${at.bottom + 4}px`;
    menu.style.left = `${Math.min(at.left, innerWidth - menu.offsetWidth - 8)}px`;
    menu.querySelector("button")?.focus();
  });
  // Arrow keys move through the items.
  menu.addEventListener("keydown", (e) => {
    const items = [...menu.querySelectorAll("button")];
    const at = items.indexOf(document.activeElement);
    const to = e.key === "ArrowDown" ? at + 1 : e.key === "ArrowUp" ? at - 1 : null;
    if (to === null) return;
    e.preventDefault();
    items[(to + items.length) % items.length].focus();
  });
  return [button, menu];
}

/** `onStar`: what the star does; `onEdit`: what Edit details does (no Edit details button without it: the panel has
 *  its own, a pencil by its title); `onRead`: what Read does (no Read button without it);
 *  `onHomebrew(kind)`: what a Create menu item does, with its kind (`KINDS[].id`) (no Create without it); `onAi`:
 *  what Kolly AI does (no Kolly AI without it: Kolly isn't ready). */
export function details(b, { onStar, onRead, onEdit, onHomebrew, onAi }) {
  const body = el("div", { className: "body" });
  const wrap = el("div", { className: "cover-wrap" });
  const star = el("button", { type: "button", className: "star" }, icon(ICONS.star, b.starred));
  star.setAttribute("aria-pressed", String(b.starred));
  star.setAttribute("aria-label", `Favourite: ${b.name}`);
  star.onclick = onStar;
  wrap.append(star);
  cover(b).then(
    (src) => {
      wrap.prepend(el("img", { className: "cover", src, alt: "" }));
      star.classList.add("on-cover");
      lead.classList.add("fit"); // the buttons now take the cover's width
    },
    () => {},
  );
  const actions = el("div", { className: "actions" });
  // The cover and its buttons: Read as wide as the cover, the others half as wide (the full width without a cover).
  const lead = el("div", { className: "lead" }, wrap, actions);
  if (onRead) {
    const read = el("button", { type: "button", className: "btn primary read", textContent: "Read" });
    read.onclick = onRead;
    actions.append(read);
  }
  // The file's path is the way to its folder: the file manager opens with the file selected (the file isn't opened).
  const folderName = store.folders.find((f) => f.id === b.folder)?.name ?? "";
  // Only the file and the folder it's in: ".../folder/file.pdf"; the whole path is read out.
  const parts = `${folderName}/${b.path}`.split("/");
  const shortPath = `${parts.length > 2 ? ".../" : ""}${parts.slice(-2).join("/")}`;
  const reveal = el("button", { type: "button", className: "reveal path", textContent: shortPath });
  reveal.setAttribute("aria-label", `Show ${parts.join("/")} in its folder`);
  const error = el("p", { className: "error", hidden: true });
  error.setAttribute("role", "alert");
  reveal.onclick = () =>
    revealPdf(b).then(
      () => (error.hidden = true),
      (e) => {
        error.textContent = `Couldn't show it in its folder. ${e.message ?? e}`;
        error.hidden = false;
      },
    );
  if (onEdit) {
    const edit = el("button", { type: "button", className: "btn", textContent: "Edit details" });
    edit.onclick = onEdit;
    actions.append(edit);
  }
  if (onAi) {
    const ai = el("button", { type: "button", className: "btn", textContent: "✨ Kolly AI" });
    ai.setAttribute("aria-label", `Kolly AI for ${b.name}`);
    ai.onclick = onAi;
    actions.append(ai);
  }
  if (onHomebrew) actions.append(...createMenu(onHomebrew));
  body.append(lead, el("h3", { className: "name", textContent: b.name }));
  if (b.tags.length) body.append(el("ul", { className: "tags" }, ...b.tags.map((t) => el("li", { textContent: t }))));
  if (b.short) body.append(el("p", { className: "short", textContent: b.short }));
  if (b.description) body.append(el("p", { className: "description", textContent: b.description }));
  const pages = el("dd", { textContent: "—" });
  // Read for each PDF shown; unknown when it can't be read.
  pageCount(b).then((n) => (pages.textContent = count.format(n)), () => {});
  const facts = [
    ["Added", b.added ? date.format(b.added) : "—"],
    ["Pages", pages],
    ["Size on disk", b.size === undefined ? "—" : size(b.size)],
    ["File", el("dd", {}, reveal, error)],
  ];
  body.append(el("dl", { className: "facts" }, ...facts.flatMap(([k, v]) => [el("dt", { textContent: k }), typeof v === "string" ? el("dd", { textContent: v }) : v])));
  return body;
}
