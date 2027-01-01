import { describe, expect, it } from "vitest";
import { allowedFill, applied, conformTags, pagesTextPrompt, prompt, promptProblem, readAnswer, suggestion, taggingOf, textNote, tooLittleText, wanted, MAX_TEXT_CHARS } from "./ai.js";

const TAGS = { tags: true, name: false, short: false, description: false };
const ALL = { tags: true, name: true, short: true, description: true };
const ask = (o) => prompt({ fileName: "x.pdf", vocabulary: [], onlyVocabulary: false, maxTags: 5, note: "", want: TAGS, extra: "", ...o });

describe("Kolly AI's prompt", () => {
  it("asks for tags only as a JSON array in the file's language", () => {
    const p = ask({ fileName: "Curse of Strahd.pdf" });
    expect(p).toContain('Given the filename: "Curse of Strahd.pdf"');
    expect(p).toContain("Suggest 2-5 tags");
    expect(p).toContain("Use the same language as the filename.");
    expect(p).toContain("JSON array of strings");
    expect(p).not.toContain("Additional instructions");
  });

  it("asks for more than tags as a JSON object with only the keys wanted, the user's instructions before the format", () => {
    const want = { tags: false, name: true, short: true, description: false };
    const p = ask({ note: "Text from the PDF:\n<<<\nhi\n>>>\n", want, extra: "  Mention the level range. " });
    expect(p).toContain('"name" (string), "short_description" (string).');
    expect(p).not.toContain('"tags" (array');
    expect(p).toContain("the filename and the provided content");
    expect(p.indexOf("Mention the level range.")).toBeLessThan(p.indexOf("Respond with ONLY"));
  });

  it("asks for a vocabulary's tags, strictly when only those may be used, and for a single tag", () => {
    const p = ask({ vocabulary: ["Maps", "Lore"], maxTags: 1 });
    expect(p).toContain("Preferred tag list: [Maps, Lore]");
    expect(p).toContain("exactly 1 tag");
    const strict = ask({ vocabulary: ["Maps", "Lore"], onlyVocabulary: true, maxTags: 3 });
    expect(strict).toContain("Allowed tags: [Maps, Lore]. Use ONLY tags from this list");
    expect(strict).toContain("up to 3");
  });

  it("asks for the JSON first and then the PDF's text, only when wanted", () => {
    const p = ask({ textPages: 20 });
    expect(p).toContain("Start your answer with a JSON array of strings");
    expect(p).not.toContain("ONLY a JSON");
    expect(p.indexOf("pages 1 to 20 of the attached PDF")).toBeGreaterThan(p.indexOf("JSON array"));
    expect(ask({})).toContain("Respond with ONLY a JSON array of strings, nothing else.");
    expect(ask({})).not.toContain("--- Page");
  });

  it("asks for a batch of pages as text, cuts long text and refuses a scan", () => {
    expect(pagesTextPrompt(11, 20)).toContain("pages 11 to 20 of a PDF");
    // Hybrid: too little text per page counts as a scan, even with some text (a typed cover on a scanned book).
    expect(tooLittleText(["x".repeat(250), "", null])).toBe(true);
    expect(tooLittleText(["x".repeat(300), "", ""])).toBe(false);
    expect(tooLittleText([" \n "])).toBe(true);
    expect(tooLittleText([])).toBe(true);
    // A flip book printed from the browser: pictures of pages, each with the same header.
    const header = (n) => `21/05/2026, 20:50 ANGELARIUM ORACLE OF EMANATIONS Pages 1-50 - Flip PDF Download | FlipHTML5 https://fliphtml5.com/rxcwj/ipim/basic ${n}/146`;
    const book = Array.from({ length: 39 }, (_, i) => header(i + 1));
    expect(tooLittleText(book)).toBe(true);
    const words = (i) => Array.from({ length: 50 }, (_, n) => `w${String.fromCharCode(97 + i)}${String.fromCharCode(97 + (n % 26))}`).join(" ");
    expect(tooLittleText(book.slice(0, 26).map((h, i) => `${h} ${words(i)}`))).toBe(false);
    expect(() => textNote("   \n  ")).toThrow("scanned");
    const note = textNote("word ".repeat(30_000));
    expect(note).toContain("(first part only)");
    expect(note.length).toBeLessThan(MAX_TEXT_CHARS + 100);
  });

  it("asks for no tags when only an empty vocabulary's are allowed", () => {
    expect(allowedFill(ALL, [], true)).toEqual({ ...ALL, tags: false });
    expect(allowedFill(ALL, ["Maps"], true).tags).toBe(true);
    expect(allowedFill(ALL, [], false).tags).toBe(true);
  });

  it("leaves tags out for a PDF that has enough", () => {
    const fill = { tags: true, name: false, short: false, description: false };
    expect(wanted({ tags: ["a", "b"] }, fill, 2).tags).toBe(false);
    expect(wanted({ tags: ["a"] }, fill, 2).tags).toBe(true);
    expect(wanted({ tags: [] }, { ...fill, index: true }, 2).index).toBe(true);
    expect(wanted({ tags: [], indexed: true }, { ...fill, index: true }, 2).index).toBe(false);
  });
});

describe("reading the AI's answer", () => {
  it("reads a tag array with text around it and limits it", () => {
    expect(readAnswer('Sure! Here you go:\n["Maps", "maps", " Dragons ", "", "Lore"]\nEnjoy.', TAGS, 2, false).tags).toEqual(["Maps", "Dragons"]);
    expect(() => readAnswer("no idea", TAGS, 5, false)).toThrow("couldn't be read");
    expect(() => readAnswer("[]", TAGS, 5, false)).toThrow();
    // Only vocabulary tags allowed: none fitting is an answer.
    expect(readAnswer("[]", TAGS, 5, true).tags).toEqual([]);
    expect(() => readAnswer("no idea", TAGS, 5, true)).toThrow();
  });

  it("reads an object, keeping only what was asked", () => {
    const answer = '```json\n{"tags": ["Maps"], "name": " Lair ", "short_description": "", "description": "Long.", "extra": 1}\n```';
    expect(readAnswer(answer, { tags: true, name: true, short: true, description: false }, 5, false)).toEqual({ tags: ["Maps"], name: "Lair", short: null, description: null });
    expect(() => readAnswer('{"tags": []}', ALL, 5, false)).toThrow();
    expect(() => readAnswer('{"tags": []}', ALL, 5, true)).toThrow();
  });

  it("gives tags the spelling of the vocabulary, then of tags in use, and drops others with only the vocabulary", () => {
    expect(conformTags(["MAPS", "lore", "élfes", "Undead", "dragons", "Maps"], ["Maps", "Dragons"], ["Lore", "maps", "Élfes"], false)).toEqual(["Maps", "Lore", "Élfes", "Undead", "Dragons"]);
    expect(conformTags(["maps", "Undead", "lore"], ["Maps", "Dragons"], ["Lore"], true)).toEqual(["Maps"]);
    expect(conformTags(["Undead"], [], ["Undead"], true)).toEqual([]);
  });

  it("cuts to the maximum after dropping tags outside the vocabulary", () => {
    const s = suggestion('["Undead", "Lore", "Maps"]', TAGS, { vocabulary: ["Maps", "Lore"], inUse: [], onlyVocabulary: true, maxTags: 2 });
    expect(s.tags).toEqual(["Lore", "Maps"]);
  });
});

describe("applying a result", () => {
  const book = { name: "a", tags: ["Maps"], short: "Old short", description: "Old long" };
  const result = (r) => ({ tags: [], name: null, short: null, description: null, ...r });

  it("adds tags to the PDF's own, each once", () => {
    expect(applied(book, result({ tags: ["maps", "Dragons"] }), { tags: ["maps", "Dragons"], name: "", short: "", description: "" })).toEqual({
      tags: ["Maps", "Dragons"],
      name: "a",
      short: "Old short",
      description: "Old long",
    });
  });

  it("replaces a name or description only when asked for and not left empty", () => {
    const r = result({ name: "Lair", short: "New short", description: "New long" });
    expect(applied(book, r, { tags: [], name: " Dragon Lair ", short: "", description: "Edited long" })).toEqual({ tags: ["Maps"], name: "Dragon Lair", short: "Old short", description: "Edited long" });
    expect(applied(book, result({}), { tags: [], name: "X", short: "Y", description: "Z" }).name).toBe("a");
  });
});

describe("tagging settings", () => {
  it("puts back the defaults for what's missing or out of range", () => {
    expect(taggingOf({})).toEqual({ skipWithTags: 5, maxTags: 5, method: "hybrid", prompts: [] });
    const t = taggingOf({ tagging: { tagLanguage: "fr", maxTags: 50, method: "pdf", prompts: [{ name: "A", text: "B", vocabulary: ["x", "X"] }, { name: 1 }] } });
    // The methods there are no more ("thumbnail", "pages") become Hybrid.
    expect(taggingOf({ tagging: { method: "thumbnail" } }).method).toBe("hybrid");
    expect(taggingOf({ tagging: { method: "pages" } }).method).toBe("hybrid");
    expect(t).toMatchObject({ maxTags: 5, method: "pdf", prompts: [{ name: "A", text: "B", vocabulary: ["x"], vocabularyOnly: false }] });
    expect(t).not.toHaveProperty("tagLanguage"); // a removed setting, dropped from older saved data
    // Older data kept one "only the vocabulary" for every prompt: each prompt without its own takes it.
    const old = taggingOf({ tagging: { vocabularyOnly: true, prompts: [{ name: "A", text: "B" }, { name: "C", text: "D", vocabularyOnly: false }] } });
    expect(old.prompts.map((p) => p.vocabularyOnly)).toEqual([true, false]);
    expect(old).not.toHaveProperty("vocabularyOnly");
  });

  it("needs a prompt's name and text, and a unique name", () => {
    const prompts = [{ name: "Setting", text: "t", vocabulary: [] }];
    expect(promptProblem(prompts, { name: " ", text: "x" })).toContain("name");
    expect(promptProblem(prompts, { name: "setting", text: "x" })).toContain("already");
    expect(promptProblem(prompts, { name: "setting", text: "x" }, 0)).toBeNull();
  });
});
