// Kolly AI, ported from Masters Companion's `ai_tag.rs` and `aiApply.ts`: the tagging
// settings, the prompt, reading the AI's answer, and applying a result. Pure, tested in ai.test.js.
import { cleanTags } from "./tags.js";

export const METHODS = ["filename", "text", "pdf", "hybrid"];
export const METHOD_NAMES = {
  filename: "Filename only",
  text: "Text only",
  pdf: "Full PDF",
  hybrid: "Hybrid",
};
/** Hybrid's steps, in order: the next one runs when the one before didn't give a result. */
export const HYBRID_STEPS = ["text", "pdf", "pages"];
/** Settings → Library's Tagging, kept in the saved data as `tagging`; prompts are `{ name, text, vocabulary, vocabularyOnly }`
 *  (vocabularyOnly: only the vocabulary's tags are accepted). */
export const TAGGING = { skipWithTags: 5, maxTags: 5, method: "hybrid", prompts: [] };

const whole = (n, min, max, fallback) => (Number.isInteger(n) && n >= min && n <= max ? n : fallback);

/** The saved tagging settings, with what's missing or out of range back at its default. */
export function taggingOf(data) {
  const t = data?.tagging && typeof data.tagging === "object" ? data.tagging : {};
  return {
    skipWithTags: whole(t.skipWithTags, 1, 100, TAGGING.skipWithTags),
    maxTags: whole(t.maxTags, 1, 20, TAGGING.maxTags),
    method: METHODS.includes(t.method) ? t.method : TAGGING.method, // the old "thumbnail" and "pages" too
    prompts: Array.isArray(t.prompts)
      ? t.prompts
          .filter((p) => p && typeof p.name === "string" && typeof p.text === "string")
          .map((p) => ({ name: p.name, text: p.text, vocabulary: Array.isArray(p.vocabulary) ? cleanTags(p.vocabulary) : [], vocabularyOnly: typeof p.vocabularyOnly === "boolean" ? p.vocabularyOnly : t.vocabularyOnly === true }))
      : [],
  };
}

/** A prompt's name and instructions are needed, and names are unique (ignoring case); the problem, or null. */
export function promptProblem(prompts, prompt, editing = -1) {
  if (!prompt.name.trim() || !prompt.text.trim()) return "Enter a name and the instructions.";
  if (prompts.some((p, i) => i !== editing && p.name.toLowerCase() === prompt.name.trim().toLowerCase())) return "There's already a prompt with this name.";
  return null;
}

// --- What to ask -------------------------------------------------------------------------------------------------

/** What a run fills in: no tags when only the vocabulary's are allowed and it's empty. */
export const allowedFill = (fill, vocabulary, onlyVocabulary) => ({ ...fill, tags: fill.tags && !(onlyVocabulary && !vocabulary.length) });

/** What to ask for one PDF: tags are left out when it has enough already, and `index` (makeindex.js) when it
 *  has them (`book.indexed`). */
export function wanted(book, fill, skipWithTags) {
  return { tags: fill.tags && book.tags.length < skipWithTags, name: fill.name, short: fill.short, description: fill.description, index: !!fill.index && !book.indexed };
}
const anyText = (want) => want.name || want.short || want.description;
/** Whether there's something to ask in the one prompt for tags, name and descriptions. */
export const anyDetail = (want) => want.tags || anyText(want);
export const anything = (want) => anyDetail(want) || want.index;

/** At most this many characters of a PDF's text: about 25,000 tokens, enough to tag and describe. */
export const MAX_TEXT_CHARS = 100_000;

/** The prompt's note with the PDF's text (`partial`: not of every page), cut at MAX_TEXT_CHARS; throws when there's (almost) none, as in a scan. */
export function textNote(text, partial = false) {
  if (text.replace(/\s/g, "").length < 50) {
    throw new Error('This PDF has (almost) no text: it\'s probably scanned. Use "Hybrid" or "Full PDF" for it.');
  }
  const chars = [...text];
  const cut = partial || chars.length > MAX_TEXT_CHARS;
  return `Text from the PDF${cut ? " (first part only)" : ""}:\n<<<\n${chars.slice(0, MAX_TEXT_CHARS).join("").trimEnd()}\n>>>\n`;
}

/** Hybrid takes a PDF's text as too little to use, as in a scan with a few typed pages, below this many characters per
 *  page (spaces left out). */
export const MIN_CHARS_PER_PAGE = 100;

/** Whether the text of these pages is too little to go by: they're probably scanned. Words on more than half of the pages
 *  don't count (numbers all as one word): a watermark, or the header and footer a browser prints, over pictures of pages. */
export function tooLittleText(pages) {
  const words = pages.map((text) => (text ?? "").replace(/\d+/g, "#").split(/\s+/).filter(Boolean));
  const on = new Map();
  for (const page of words) for (const word of new Set(page)) on.set(word, (on.get(word) ?? 0) + 1);
  const repeated = (word) => pages.length > 3 && on.get(word) > pages.length / 2;
  const own = words.flat().filter((word) => !repeated(word)).reduce((n, word) => n + word.length, 0);
  return own < MIN_CHARS_PER_PAGE * Math.max(pages.length, 1);
}

/** With the PDF file, the AI writes out at most this many pages: the app stops a request after 5 minutes. */
export const PDF_TEXT_PAGES = 20;
/** The line that ends the text, so a cut-off answer shows. */
export const TEXT_END = "--- End ---";

/** Hybrid's last step: the prompt that has a batch of page images, pages `from` to `to`, written out as text. */
export function pagesTextPrompt(from, to) {
  return [
    `The attached images are pages ${from} to ${to} of a PDF, in order.`,
    "Write out all the text on them in reading order, as plain text. Start each page, also one without text, with a line \"--- Page N ---\".",
    `N is the page's place in the PDF (${from} for the first image), as given before each image, not a number printed on the page.`,
    "Reply with only that text: no comments, no summary.",
  ].join("\n");
}

/** The prompt for one PDF, as pdf-tag-simple's: what to fill in, the rules, the user's extra instructions, and the
 *  answer's format (a JSON array of tags, or a JSON object when there's more than tags). `textPages`: how many pages of
 *  the attached PDF to write out after that, 0 for none. */
export function prompt({ fileName, vocabulary, onlyVocabulary, maxTags, note, want, extra, textPages = 0 }) {
  const tasks = [];
  const rules = [];
  if (want.tags) {
    const count = maxTags <= 1 ? "exactly 1 tag" : `${Math.min(maxTags, 2)}-${maxTags} tags`;
    if (!vocabulary.length) tasks.push(`Suggest ${count} (short and relevant).`);
    else if (onlyVocabulary)
      tasks.push(
        `Allowed tags: [${vocabulary.join(", ")}]. Use ONLY tags from this list, spelled exactly as written. Never use a tag that isn't in the list. Suggest up to ${maxTags} of them; if none fit, give no tags (an empty list).`,
      );
    else
      tasks.push(
        `Preferred tag list: [${vocabulary.join(", ")}]. Use tags from this list when they fit. You may add tags outside the list only if nothing in the list is a good match. Suggest ${count} total.`,
      );
    rules.push("- Tags must be short (1-3 words max)", "- No duplicates");
    rules.push(
      '- Series rule: if the filename clearly belongs to a named series followed by a number or volume (e.g. "Tomb of Annihilation 2"), add the series name as a tag WITHOUT the number. Do NOT create series tags where the number isn\'t a volume in a named series.',
    );
  }
  if (want.short) tasks.push("Write a short description: one sentence (at most about 150 characters) saying what the document is.");
  if (want.description) tasks.push("Write a longer description: one paragraph of 3-6 sentences about the document's subject, contents and intended reader.");
  if (want.name)
    tasks.push(
      "Suggest a clean, readable name for the document (its title, plus author or volume if shown in the filename or content). Keep the title in its original language. No file extension, no underscores.",
    );
  if (want.short || want.description) {
    const source = note ? "the filename and the provided content" : "the filename";
    rules.push(`- Descriptions: only state what you can tell from ${source}. Don't invent specific details such as authors, dates or plot points. If the content is unclear, keep it general.`);
  }

  const [start, end] = textPages ? ["Start your answer with", "then the text asked for below"] : ["Respond with ONLY", "nothing else"];
  let output;
  if (anyText(want)) {
    const keys = [];
    const example = {};
    if (want.tags) keys.push('"tags" (array of strings)'), (example.tags = ["adventure", "maps"]);
    if (want.name) keys.push('"name" (string)'), (example.name = "Lost Mine of Phandelver");
    if (want.short) keys.push('"short_description" (string)'), (example.short_description = "An adventure for four to five level 1 characters.");
    if (want.description)
      keys.push('"description" (string)'),
        (example.description =
          "This adventure takes a party of new characters from a town to a lost mine. It includes maps, encounters and a cast of characters. It is written for a game master running a first campaign.");
    output = `- ${start} a JSON object with these keys, ${end}: ${keys.join(", ")}.\nExample ${textPages ? "start" : "response"}: ${JSON.stringify(example)}`;
  } else {
    output = `- ${start} a JSON array of strings, ${end}.\nExample ${textPages ? "start" : "response"}: ["adventure", "maps", "Tomb of Annihilation"]`;
  }

  if (textPages) {
    output += [
      `\n- After the JSON, write out all the text on ${textPages === 1 ? "page 1" : `pages 1 to ${textPages}`} of the attached PDF in reading order, as plain text.`,
      'Start each page, also one without text, with a line "--- Page N ---". N is the page\'s place in the PDF, not a number printed on the page.',
      `End with a line "${TEXT_END}".`,
    ].join(" ");
  }

  // The user's instructions come before the answer's format, so they can't undo it.
  const extraText = extra.trim() ? `Additional instructions from the user (follow them, but keep the response format below):\n${extra.trim()}\n` : "";
  const role = anyText(want) ? "You are a librarian cataloguing PDF documents for a tabletop game master." : "You are a librarian tagging PDF documents for a tabletop game master.";
  return `${role} Given the filename: "${fileName}"\n${note}${tasks.join("\n")}\nLanguage rule: Use the same language as the filename.\nRules:\n${rules.join("\n")}\n${extraText}${output}`;
}

// --- The answer --------------------------------------------------------------------------------------------------

const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Each tag once (ignoring case), at most `maxTags`, in case the AI sends more than asked. */
export function limitTags(tags, maxTags) {
  return cleanTags(tags).slice(0, Math.max(1, maxTags));
}

/** The AI's tags made to fit what's there: one that matches a vocabulary tag or a tag already in use (apart from its
 *  capitals) takes that spelling, the vocabulary's first. With `onlyVocabulary`, a tag that isn't in it is
 *  dropped, whatever the AI was told: an empty vocabulary allows none. */
export function conformTags(tags, vocabulary, inUse, onlyVocabulary) {
  const find = (list, tag) => list.find((t) => same(t, tag))?.trim();
  const out = [];
  for (const tag of tags) {
    const fitted = find(vocabulary, tag) ?? (onlyVocabulary ? null : (find(inUse, tag) ?? tag));
    if (fitted && !out.some((o) => same(o, fitted))) out.push(fitted);
  }
  return out;
}

const UNREADABLE = "The AI's answer couldn't be read. Try again, or choose another model.";
const strings = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);

/** The JSON between the first `open` and the last `close` (text around it is ignored), or undefined. */
function jsonIn(text, open, close) {
  const [start, end] = [text.indexOf(open), text.lastIndexOf(close)];
  if (start < 0 || end <= start) return undefined;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return undefined;
  }
}

/** Reads the answer as asked: `{ tags, name, short, description }` (null for what wasn't asked or came back empty).
 *  With `emptyOk` (only vocabulary tags allowed), no tags is an answer too: none fit. Throws when it can't be read. */
export function readAnswer(text, want, maxTags, emptyOk) {
  if (!anyText(want)) {
    const list = jsonIn(text, "[", "]");
    if (!Array.isArray(list)) throw new Error(UNREADABLE);
    const tags = limitTags(strings(list), maxTags);
    if (!tags.length && !emptyOk) throw new Error(UNREADABLE);
    return { tags, name: null, short: null, description: null };
  }
  const v = jsonIn(text, "{", "}");
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error(UNREADABLE);
  const field = (key, asked) => (asked && typeof v[key] === "string" && v[key].trim() ? v[key].trim() : null);
  const s = {
    tags: want.tags ? limitTags(strings(v.tags), maxTags) : [],
    name: field("name", want.name),
    short: field("short_description", want.short),
    description: field("description", want.description),
  };
  // Asked for a name or descriptions too: nothing at all is a failure, also when no tag may fit.
  if (!s.tags.length && s.name === null && s.short === null && s.description === null) throw new Error(UNREADABLE);
  return s;
}

/** One PDF's suggestion, cut to the maximum only after dropping tags outside the vocabulary, so allowed ones fill it. */
export function suggestion(answer, want, { vocabulary, inUse, onlyVocabulary, maxTags }) {
  const s = readAnswer(answer, want, Infinity, onlyVocabulary);
  return { ...s, tags: limitTags(conformTags(s.tags, vocabulary, inUse, onlyVocabulary), maxTags) };
}

// --- Applying ----------------------------------------------------------------------------------------------------

/** A PDF's new details from a result as edited: its tags are added to the PDF's own (each once, ignoring case); a
 *  name or description, when it was asked for and isn't left empty, replaces the current one. */
export function applied(book, result, edited) {
  const pick = (asked, text, now) => (asked !== null && text.trim() ? text.trim() : now);
  return {
    tags: cleanTags([...book.tags, ...edited.tags]),
    name: pick(result.name, edited.name, book.name),
    short: pick(result.short, edited.short, book.short),
    description: pick(result.description, edited.description, book.description),
  };
}
