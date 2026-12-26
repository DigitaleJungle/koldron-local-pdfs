// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./koldron.js", () => ({ call: vi.fn() }));
vi.mock("./pdf.js", () => ({}));
const { tagInput } = await import("./taginput.js");

// jsdom has no popovers.
const matches = Element.prototype.matches;
Element.prototype.matches = function (s) {
  return s === ":popover-open" ? !!this.popoverOpen : matches.call(this, s);
};
HTMLElement.prototype.showPopover = function () { this.popoverOpen = true; };
HTMLElement.prototype.hidePopover = function () { this.popoverOpen = false; };
Element.prototype.scrollIntoView = () => {};

describe("the tag field", () => {
  let field;
  const list = () => field.element.querySelector(".suggestions");
  const isOpen = () => list().matches(":popover-open");
  const key = (k) => field.input.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
  const type = (text) => {
    field.input.value = text;
    field.input.dispatchEvent(new Event("input"));
  };
  const mouse = (movementX) => {
    const e = new MouseEvent("mousemove", { bubbles: true });
    Object.defineProperties(e, { movementX: { value: movementX }, movementY: { value: 0 } });
    list().firstChild.dispatchEvent(e);
  };
  beforeEach(() => {
    field = tagInput({ id: "t", suggestions: ["Lore", "Maps", "Monsters"] });
    document.body.replaceChildren(field.element);
    field.reset([]);
    field.input.focus();
  });

  it("opens its list on typing, not on focus, and closes it once a tag is added or the field is empty", () => {
    expect(isOpen()).toBe(false);
    type("m");
    expect(isOpen()).toBe(true);
    type("");
    expect(isOpen()).toBe(false);
    type("m");
    key("Tab");
    expect(field.tags).toEqual(["Maps"]);
    expect(isOpen()).toBe(false);
  });

  it("opens with the arrows, down from the first and up from the last", () => {
    key("ArrowUp");
    key(",");
    key("ArrowDown");
    key(",");
    expect(field.tags).toEqual(["Monsters", "Lore"]);
  });

  it("adds what's typed though the list opened under a resting mouse; one that moves picks", () => {
    type("map");
    mouse(0);
    key(",");
    type("mon");
    mouse(1);
    key(",");
    expect(field.tags).toEqual(["map", "Monsters"]);
  });
});
