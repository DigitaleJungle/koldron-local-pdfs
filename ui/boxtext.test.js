import { describe, expect, it } from "vitest";
import { textInBox } from "./boxtext.js";

// Words as pdf.js gives them: x, baseline y, width, height (font size).
const word = (str, x, y, h = 10) => ({ str, x, y, w: str.length * h * 0.5, h });

describe("text in a box", () => {
  const items = [
    word("Owlbear", 10, 20, 16), // larger: a heading
    word("Large", 10, 40),
    word("monstrosity,", 40, 40),
    word("unaligned", 102, 40),
    word("It hunts at night and", 10, 52),
    word("sleeps by day.", 10, 64), // short and ends a sentence: the paragraph ends
    word("Owls fear it.", 10, 76),
    word("Far away", 400, 40), // outside the box
    word("Next line", 10, 120), // a wide gap: a new paragraph
  ];

  it("joins words into lines, marks headings and paragraphs, and leaves out what's outside", () => {
    expect(textInBox(items, { x0: 0, y0: 0, x1: 200, y1: 200 })).toBe(
      "# Owlbear\n\nLarge monstrosity, unaligned\nIt hunts at night and\nsleeps by day.\n\nOwls fear it.\n\nNext line",
    );
  });

  it("is empty for a box with no text (a scanned page)", () => {
    expect(textInBox(items, { x0: 300, y0: 100, x1: 350, y1: 110 })).toBe("");
    expect(textInBox([], { x0: 0, y0: 0, x1: 10, y1: 10 })).toBe("");
  });

  it("leaves out letters a font has no text for, so a decorative title is no line at all", () => {
    expect(textInBox([word("\uE044\uE052\uE041 \uE048", 0, 10, 16), word("Large beast", 0, 30)], { x0: 0, y0: 0, x1: 100, y1: 40 })).toBe("Large beast");
  });

  it("joins pieces of one word without a space", () => {
    expect(textInBox([word("Multi", 0, 10), word("attack.", 25, 10)], { x0: 0, y0: 0, x1: 100, y1: 20 })).toBe("Multiattack.");
  });
});
