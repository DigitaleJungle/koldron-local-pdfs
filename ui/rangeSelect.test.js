import { describe, expect, it } from "vitest";
import { rangeSelector } from "./rangeSelect.js";

const order = ["a", "b", "c", "d", "e", "f"];
const picked = (s) => order.filter((p) => s.has(p)).join("");

describe("selecting a range with Shift", () => {
  it("a click picks one, Shift+click picks everything up to it", () => {
    const s = new Set();
    const click = rangeSelector();
    click("b", false, order, s);
    click("e", true, order, s);
    expect(picked(s)).toBe("bcde");
  });

  it("a next Shift+click moves the end, also backwards past the anchor", () => {
    const s = new Set();
    const click = rangeSelector();
    click("c", false, order, s);
    click("f", true, order, s);
    click("d", true, order, s);
    expect(picked(s)).toBe("cd");
    click("a", true, order, s);
    expect(picked(s)).toBe("abc");
  });

  it("Shift+clicking the same end again undoes the range, keeping PDFs picked by hand", () => {
    const s = new Set(["e"]);
    const click = rangeSelector();
    click("b", false, order, s);
    click("f", true, order, s);
    expect(picked(s)).toBe("bcdef");
    click("f", true, order, s);
    expect(picked(s)).toBe("be");
  });

  it("deselects a range when the anchor was deselected", () => {
    const s = new Set(order);
    const click = rangeSelector();
    click("b", false, order, s);
    click("d", true, order, s);
    expect(picked(s)).toBe("aef");
  });

  it("is a normal click without an anchor, or when the anchor is filtered out", () => {
    const s = new Set();
    const click = rangeSelector();
    click("c", true, order, s);
    expect(picked(s)).toBe("c");
    click("e", true, ["d", "e"], s);
    expect(picked(s)).toBe("ce");
  });
});
