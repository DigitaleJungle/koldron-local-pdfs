import { describe, expect, it } from "vitest";
import { addTag, applyTags, cleanTags, suggest, tagsOn } from "./tags.js";

describe("tags", () => {
  it("are cleaned: trimmed, no empties, the first spelling wins", () => {
    expect(cleanTags([" a", "b ", "A", "", "  ", "c"])).toEqual(["a", "b", "c"]);
  });

  it("are added tidied, once", () => {
    expect(addTag(["Maps"], "  big   map, ")).toEqual(["Maps", "big map"]);
    expect(addTag(["Maps"], "maps")).toEqual(["Maps"]);
    expect(addTag(["Maps"], " , ")).toEqual(["Maps"]);
  });

  it("suggest tags in use not in the field that contain what's typed, 50 at most", () => {
    expect(suggest(["Maps", "Dragons", "Dungeon"], ["maps"], "D")).toEqual(["Dragons", "Dungeon"]);
    expect(suggest(["Maps", "Dragons"], [], "")).toEqual(["Maps", "Dragons"]);
    expect(suggest(Array.from({ length: 80 }, (_, i) => `t${i}`), [], "").length).toBe(50);
  });

  it("Edit tags adds, then removes ignoring case (a tag both added and removed is removed)", () => {
    expect(applyTags(["Maps", "Lore"], ["Town", "maps"], ["LORE"])).toEqual(["Maps", "Town"]);
    expect(applyTags(["Maps"], ["Town"], ["town"])).toEqual(["Maps"]);
  });

  it("lists the tags on the selected PDFs with how many have each", () => {
    expect(tagsOn([{ tags: ["b", "a"] }, { tags: ["a"] }, { tags: [] }])).toEqual([
      ["a", 2],
      ["b", 1],
    ]);
  });
});
