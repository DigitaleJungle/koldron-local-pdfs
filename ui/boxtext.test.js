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

  it("reads two columns one after the other, a title across them first", () => {
    const rows = [1, 2, 3, 4, 5, 6];
    const page = [word("The Sunken Keep of the Lost King", 60, 20, 16), ...rows.flatMap((n) => [word(`left ${n} goes on and on`, 10, 30 + n * 12), word(`right ${n} goes on and on`, 160, 30 + n * 12)])];
    const all = { x0: 0, y0: 0, x1: 400, y1: 200 };
    expect(textInBox(page, all)).toBe(["# The Sunken Keep of the Lost King", "", ...rows.map((n) => `left ${n} goes on and on`), ...rows.map((n) => `right ${n} goes on and on`)].join("\n"));
    // A table selected on its own keeps its rows.
    const cells = ["Protection from Energy", "Blur", "Darkness", "Augury", "Web", "Knock"].flatMap((name, n) => [word(name, 10, 12 + n * 12), word("Evocation", 140, 12 + n * 12)]);
    expect(textInBox(cells, all).split("\n")[0]).toBe("Protection from Energy Evocation");
    // One column, word by word, with a table's gap in the middle of two rows: still read across.
    const prose = rows.flatMap((n) => [0, 1, 2, 3, 4, 5].map((i) => word("words", 10 + i * 28 + n, 20 + n * 12)));
    const table = [word("Str 27", 10, 120), word("Dex 10", 120, 120), word("Con 25", 10, 132), word("Int 16", 120, 132)];
    expect(textInBox([...prose, ...table], all)).toContain("Str 27 Dex 10\nCon 25 Int 16");
  });

  it("joins pieces of one word without a space", () => {
    expect(textInBox([word("Multi", 0, 10), word("attack.", 25, 10)], { x0: 0, y0: 0, x1: 100, y1: 20 })).toBe("Multiattack.");
  });
});
