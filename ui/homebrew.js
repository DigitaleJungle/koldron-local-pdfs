// Text taken from a PDF, made into a homebrew draft (Koldron's `homebrew.openDraft`) without AI: a monster stat block,
// a magic item, a spell or a chapter, in the pack schema's field names (5e-database 2024). Both the 2014 and the 2024
// layouts are read. Whatever isn't recognised stays in the text fields, so nothing is lost; the user checks the form.

/** What the panel offers: its label and the Homebrew kind it opens. */
export const KINDS = [
  { id: "monster", label: "Monster", kind: "monsters" },
  { id: "magic-item", label: "Magic item", kind: "magic-items" },
  { id: "spell", label: "Spell", kind: "spells" },
  { id: "chapter", label: "Chapter", kind: "rules" },
];

const ABILITIES = ["strength", "dexterity", "constitution", "intelligence", "wisdom", "charisma"];
const SHORT = ["str", "dex", "con", "int", "wis", "cha"];
const DAMAGE = ["acid", "bludgeoning", "cold", "fire", "force", "lightning", "necrotic", "piercing", "poison", "psychic", "radiant", "slashing", "thunder"];
const CONDITIONS = ["blinded", "charmed", "deafened", "exhaustion", "frightened", "grappled", "incapacitated", "invisible", "paralyzed", "petrified", "poisoned", "prone", "restrained", "stunned", "unconscious"];
const SECTIONS = {
  traits: "special_abilities",
  actions: "actions",
  "bonus actions": "bonus_actions",
  reactions: "reactions",
  "legendary actions": "legendary_actions",
  "mythic actions": "legendary_actions",
};
const LABEL =
  /^(Armor Class|AC|Hit Points|HP|Speed|Initiative|Saving Throws|Skills|Damage Vulnerabilities|Damage Resistances|Damage Immunities|Condition Immunities|Vulnerabilities|Resistances|Immunities|Gear|Senses|Languages|Challenge|CR|Proficiency Bonus|PB)\b[:\s]*(.*)$/i;
const SMALL = new Set(["of", "the", "and", "in", "a", "an", "to", "with", "on", "or", "for", "at", "by", "from"]);

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const title = (s) => s.toLowerCase().replace(/(^|[\s(/-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase());
const ref = (kind, name) => ({ index: slug(name), name, url: `/api/${kind}/${slug(name)}` });
const num = (s) => Number(String(s).replace(/[,\s]/g, ""));

/** The text with one kind of dash and quote, PDF ligatures split, and each line trimmed. */
export function normalize(text) {
  return text
    .normalize("NFKC")
    .replace(/[−–]/g, "-")
    .replace(/\r/g, "")
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .join("\n");
}

/** The lines (a "# " heading mark taken off), blank ones as "". */
const linesOf = (text) => normalize(text).split("\n").map((l) => l.replace(/^#+\s*/, ""));

/** The lines (heading marks taken off) up to a heading after the first line that `goesOn(heading)` doesn't accept:
 *  the next thing on the page (a chapter's title, another spell) caught in the box. */
function blockOf(text, goesOn = () => false) {
  const out = [];
  for (const raw of normalize(text).split("\n")) {
    const line = raw.replace(/^#+\s*/, "");
    if (/^#+\s/.test(raw) && out.some(Boolean) && !goesOn(line)) break;
    out.push(line);
  }
  return out;
}

/** A stat block's type line starts so: a size, then a creature type ("Large beast", "Medium swarm of Tiny beasts"). */
const TYPE_LINE =
  /^(tiny|small|medium|large|huge|gargantuan)(?: or (?:tiny|small|medium|large|huge|gargantuan))?\s+(swarm|aberration|beast|celestial|construct|dragon|elemental|fey|fiend|giant|humanoid|monstrosity|ooze|plant|undead)\b/i;

/** Wrapped lines as one paragraph: a word broken with "-" at a line's end is joined again; a list item ("•", "-")
 *  starts a line of its own. */
export function unwrap(lines) {
  let out = "";
  for (const line of lines) {
    if (!line) continue;
    if (/^[•●▪]\s*/.test(line)) out += (out ? "\n" : "") + "- " + line.replace(/^[•●▪]\s*/, "");
    else if (!out) out = line;
    else if (/\p{L}-$/u.test(out) && /^\p{Ll}/u.test(line)) out = out.slice(0, -1) + line;
    else out += " " + line;
  }
  return out;
}

/** The paragraphs (blank lines between them), each unwrapped. */
export function paragraphs(lines) {
  const out = [];
  let current = [];
  for (const line of [...lines, ""]) {
    if (line) current.push(line);
    else if (current.length) {
      out.push(unwrap(current));
      current = [];
    }
  }
  return out;
}

/** The name: the first line, in title case when the PDF has it in capitals. */
function nameOf(line = "") {
  return line === line.toUpperCase() && /\p{L}/u.test(line) ? title(line) : line;
}

const firstLine = (lines) => lines.findIndex((l) => l);

/** Whether `name` reads like a named text's name ("Multiattack", "Breath Weapon (Recharge 5-6)"): a few words, each
 *  capitalised but the small ones. */
function looksLikeName(name) {
  const words = name.replace(/\([^)]*\)/g, "").trim().split(/\s+/);
  return words.length > 0 && words.length <= 8 && words.every((w, i) => /^[\p{Lu}\d]/u.test(w) || (i > 0 && SMALL.has(w.toLowerCase())));
}

/** A line starting a named text: "Name. Text" (a parenthesis may follow the name). */
function entryStart(line) {
  const m = line.match(/^([^.:]{1,60}?(?:\s*\([^)]*\))?)\.\s+(.*)$/) ?? line.match(/^([^.:]{1,60}?(?:\s*\([^)]*\))?)\.$/);
  return m && looksLikeName(m[1]) ? { name: m[1].trim(), text: m[2] ?? "" } : null;
}

/** Named texts from lines: "Name. Text" starts one; lines after it are its text (a blank line between them starts a
 *  new paragraph). Text before the first is `{ name: intro }`, with a "Label: text" start as its name. */
function namedTexts(lines, intro) {
  const out = [];
  let current = null;
  let para = [];
  const flush = () => {
    if (!current) return;
    if (para.length) current.parts.push(unwrap(para));
    para = [];
  };
  let ended = true; // a named text starts only after a finished sentence, never inside a wrapped one
  for (const line of lines) {
    const start = line && ended && entryStart(line);
    ended = !line || /[.!?:)"”]$/.test(line);
    if (start) {
      flush();
      current = { name: start.name, parts: [] };
      out.push(current);
      para = start.text ? [start.text] : [];
    } else if (!line) {
      if (current && para.length) current.parts.push(unwrap(para));
      para = [];
    } else if (current) para.push(line);
    else {
      const labelled = line.match(/^([A-Z][\w' ]{2,40}):\s+(.*)$/);
      current = { name: labelled ? labelled[1] : intro, parts: [] };
      out.push(current);
      para = [labelled ? labelled[2] : line];
    }
  }
  flush();
  return out.map((e) => ({ name: e.name, desc: e.parts.join("\n") })).filter((e) => e.name || e.desc);
}

// --- Monsters -----------------------------------------------------------------------------------------------------

/** The six scores: 2024's table ("Str 27 +8 +8"), or 2014's row under "STR DEX CON INT WIS CHA" ("27 (+8)"). With
 *  2024's, each save that differs from the modifier. */
function abilities(text) {
  const scores = {};
  const saves = {};
  for (const m of text.matchAll(/\b(str|dex|con|int|wis|cha)\s+(\d{1,2})\s+([+-]\s?\d+)\s+([+-]\s?\d+)/gi)) {
    const key = ABILITIES[SHORT.indexOf(m[1].toLowerCase())];
    scores[key] = num(m[2]);
    if (num(m[3]) !== num(m[4])) saves[key] = num(m[4]);
  }
  if (Object.keys(scores).length === 6) return { scores, saves };
  const at = text.search(/\bSTR\b/);
  if (at < 0) return { scores: {}, saves: {} };
  const found = [...text.slice(at).matchAll(/(\d{1,2})\s*\(\s*([+-]\s?\d+)\s*\)/g)].slice(0, 6);
  if (found.length < 6) return { scores: {}, saves: {} };
  return { scores: Object.fromEntries(found.map((m, i) => [ABILITIES[i], num(m[1])])), saves: {} };
}

const proficiency = (index, name, value) => ({ value, proficiency: { index, name, url: `/api/proficiencies/${index}` } });
const saveOf = (key, value) => proficiency(`saving-throw-${SHORT[ABILITIES.indexOf(key)]}`, `Saving Throw: ${SHORT[ABILITIES.indexOf(key)].toUpperCase()}`, value);

function speedOf(text) {
  const speed = {};
  for (const part of text.split(",").map((p) => p.trim()).filter(Boolean)) {
    const m = part.match(/^(walk|fly|swim|climb|burrow)\s+(.+)$/i);
    let [key, value] = m ? [m[1].toLowerCase(), m[2]] : ["walk", part];
    if (/\(hover\)/i.test(value)) {
      speed.hover = true;
      value = value.replace(/\s*\(hover\)/i, "");
    }
    if (!speed[key]) speed[key] = value.trim();
  }
  return speed;
}

function sensesOf(text) {
  const senses = {};
  for (const part of text.split(/[,;]/).map((p) => p.trim())) {
    const m = part.match(/^(blindsight|darkvision|tremorsense|truesight)\s+(.+)$/i);
    if (m) senses[m[1].toLowerCase()] = m[2];
    const passive = part.match(/passive perception\s+(\d+)/i);
    if (passive) senses.passive_perception = num(passive[1]);
  }
  return senses;
}

const found = (text, words) => words.filter((w) => new RegExp(`\\b${w}\\b`, "i").test(text));
const crOf = (s) => (s.includes("/") ? num(s.split("/")[0]) / num(s.split("/")[1]) : num(s));

/** "Description: text" (or a "Description" line alone): it and the lines after it, up to a section heading, are the
 *  monster's description. */
const DESCRIPTION = /^description(?:\s*:\s*(.*)|:?)$/i;
const isSection = (line) => SECTIONS[line.replace(/:$/, "").toLowerCase()] !== undefined;

/** A monster from its stat block. */
export function parseMonster(text) {
  return readMonster(text).monster;
}

/** The text of a monster's stat block that wasn't recognised (it went into the description), in reading order; empty
 *  for the other kinds. */
export function unrecognized(id, text) {
  return id === "monster" ? readMonster(text).unrecognized : [];
}

/** A monster, and the pieces of text it couldn't place. Those go into the description, in reading order with the
 *  "Description:" text, so nothing is lost. */
function readMonster(text) {
  const lines = blockOf(text, (heading) => isSection(heading) || DESCRIPTION.test(heading));
  const start = firstLine(lines);
  if (start < 0) return { monster: { name: "" }, unrecognized: [] };
  /** The description's pieces: `at` is where in `lines` it was, `known` whether it came after "Description:". */
  const pieces = [];
  const leftOver = (at, text) => text && pieces.push({ at, text, known: false });
  // "Description:": taken out first (its lines left blank), so nothing else reads them.
  for (let d = start + 1; d < lines.length; d++) {
    const m = lines[d].match(DESCRIPTION);
    if (!m) continue;
    const block = m[1] ? [m[1]] : [];
    let j = d + 1;
    for (; j < lines.length && !isSection(lines[j]); j++) block.push(lines[j]);
    pieces.push({ at: d, text: paragraphs(block).join("\n\n"), known: true });
    lines.fill("", d, j);
    d = j - 1;
  }
  // A name the PDF has no text for (a font without it) leaves the size and type line first: no name then.
  const named = !TYPE_LINE.test(lines[start]);
  const monster = { name: named ? nameOf(lines[start]) : "" };
  let i = named ? start + 1 : start;
  // "Huge Dragon (Chromatic), Chaotic Evil" / "Medium humanoid (any race), any alignment"
  const typeAt = lines.findIndex((l, j) => j >= i && j < i + 3 && TYPE_LINE.test(l));
  if (typeAt >= 0) {
    const m = lines[typeAt].match(/^((?:tiny|small|medium|large|huge|gargantuan)(?: or (?:tiny|small|medium|large|huge|gargantuan))?)\s+(.+?)(?:,\s*(.+))?$/i);
    if (m) {
      monster.size = title(m[1]);
      monster.type = m[2].toLowerCase();
      if (m[3]) monster.alignment = m[3].toLowerCase();
    }
    i = typeAt + 1;
  }

  // The header: labelled lines (a value may go on over the next lines), up to the first section or named text.
  const fields = {};
  let label = null;
  let end = i;
  for (; end < lines.length; end++) {
    const line = lines[end];
    if (!line) continue;
    if (isSection(line)) break;
    const m = line.match(LABEL);
    if (m) {
      label = m[1].toLowerCase();
      fields[label] = fields[label] ? `${fields[label]} ${m[2]}` : m[2];
      if (label === "challenge" || label === "cr") {
        // 2014's traits follow the Challenge line (after a Proficiency Bonus line, if any) without a heading.
        const next = lines.slice(end + 1).find((l) => l);
        if (!next || !LABEL.test(next)) {
          end++;
          break;
        }
      }
      continue;
    }
    if (/^(str|dex|con|int|wis|cha|mod|save)\b/i.test(line) || /^\d{1,2}\s*\(/.test(line)) continue;
    // The ability table's loose bits ("+8 +8", "(+0)") aren't text.
    if (/^(?:[+-]?\s?\d+|[()]|\s)+$/.test(line)) continue;
    if (label && entryStart(line)) break;
    if (label && !["challenge", "cr", "proficiency bonus", "pb", "armor class", "ac", "hit points", "hp"].includes(label)) fields[label] += ` ${line}`;
    else leftOver(end, line);
  }
  const header = lines.slice(i, end).join("\n");

  const ac = (fields["armor class"] ?? fields.ac)?.match(/\d+/);
  if (ac) monster.armor_class = [{ value: num(ac[0]) }];
  const hp = (fields["hit points"] ?? fields.hp)?.match(/^(\d+)\s*(?:\(([^)]+)\))?/);
  if (hp) {
    monster.hit_points = num(hp[1]);
    if (hp[2]) {
      monster.hit_points_roll = hp[2].trim();
      const dice = hp[2].match(/\d+d\d+/);
      if (dice) monster.hit_dice = dice[0];
    }
  }
  if (fields.speed) monster.speed = speedOf(fields.speed);

  const { scores, saves } = abilities(header);
  Object.assign(monster, scores);
  const proficiencies = Object.entries(saves).map(([k, v]) => saveOf(k, v));
  for (const m of (fields["saving throws"] ?? "").matchAll(/\b(str|dex|con|int|wis|cha)\w*\s*([+-]\s?\d+)/gi)) {
    proficiencies.push(saveOf(ABILITIES[SHORT.indexOf(m[1].toLowerCase().slice(0, 3))], num(m[2])));
  }
  for (const m of (fields.skills ?? "").matchAll(/([A-Z][a-z]+(?: of [A-Z][a-z]+| [A-Z][a-z]+)?)\s*([+-]\s?\d+)/g)) {
    proficiencies.push(proficiency(`skill-${slug(m[1])}`, `Skill: ${m[1]}`, num(m[2])));
  }
  if (proficiencies.length) monster.proficiencies = proficiencies;

  const vulnerable = fields["damage vulnerabilities"] ?? fields.vulnerabilities;
  const resistant = fields["damage resistances"] ?? fields.resistances;
  const immune = [fields["damage immunities"], fields.immunities].filter(Boolean).join("; ");
  const conditionText = [fields["condition immunities"], fields.immunities].filter(Boolean).join("; ");
  if (vulnerable && found(vulnerable, DAMAGE).length) monster.damage_vulnerabilities = found(vulnerable, DAMAGE);
  if (resistant && found(resistant, DAMAGE).length) monster.damage_resistances = found(resistant, DAMAGE);
  if (immune && found(immune, DAMAGE).length) monster.damage_immunities = found(immune, DAMAGE);
  if (conditionText && found(conditionText, CONDITIONS).length) monster.condition_immunities = found(conditionText, CONDITIONS).map((c) => ref("conditions", title(c)));

  const senses = sensesOf(fields.senses ?? header.match(/passive perception\s+\d+/i)?.[0] ?? "");
  if (Object.keys(senses).length) monster.senses = senses;
  if (fields.languages) monster.languages = fields.languages.trim();

  const challenge = fields.challenge ?? fields.cr;
  const cr = challenge?.match(/^(\d+(?:\/\d+)?)/);
  if (cr) monster.challenge_rating = crOf(cr[1]);
  const xp = challenge?.match(/XP\s*([\d,]+)|([\d,]+)\s*XP/i);
  if (xp) monster.xp = num(xp[1] ?? xp[2]);
  const pb = challenge?.match(/PB\s*\+?(\d+)/i) ?? (fields["proficiency bonus"] ?? fields.pb)?.match(/\+?(\d+)/);
  if (pb) monster.proficiency_bonus = num(pb[1]);

  // The sections: 2014's traits come first without a heading.
  let section = "special_abilities";
  let body = [];
  let bodyAt = end;
  const flush = () => {
    const list = namedTexts(body, section === "legendary_actions" ? "Legendary Actions" : "");
    // Text with no name (not "Name. Text") isn't a trait or an action.
    for (const e of list) if (!e.name) leftOver(bodyAt, e.desc);
    const named = list.filter((e) => e.name);
    if (named.length) monster[section] = [...(monster[section] ?? []), ...named];
    body = [];
  };
  lines.slice(end).forEach((line, k) => {
    const heading = SECTIONS[line.replace(/:$/, "").toLowerCase()];
    if (heading) {
      flush();
      section = heading;
      bodyAt = end + k + 1;
    } else body.push(line);
  });
  flush();

  pieces.sort((a, b) => a.at - b.at);
  const description = pieces.map((p) => p.text).filter(Boolean).join("\n\n");
  if (description) monster.description = description;
  return { monster, unrecognized: pieces.filter((p) => !p.known).map((p) => p.text) };
}

// --- Magic items --------------------------------------------------------------------------------------------------

const CATEGORIES = [
  [/^armor\b/i, "Armor", "armor"],
  [/^weapon\b/i, "Weapons", "weapons"],
  [/^wondrous item\b/i, "Wondrous Items", "wondrous-items"],
  [/^potion\b/i, "Potions", "potions"],
  [/^ring\b/i, "Rings", "rings"],
  [/^rod\b/i, "Rods", "rods"],
  [/^scroll\b/i, "Scrolls", "scrolls"],
  [/^staff\b/i, "Staffs", "staffs"],
  [/^wand\b/i, "Wands", "wands"],
];
const RARITY = /\b(very rare|uncommon|common|rare|legendary|artifact|rarity varies|varies)\b/i;

/** A magic item: its name, then "Wondrous Item, Rare (Requires Attunement)", then its text. */
export function parseMagicItem(text) {
  const lines = blockOf(text);
  const start = firstLine(lines);
  if (start < 0) return { name: "" };
  const item = { name: nameOf(lines[start]) };
  let rest = lines.slice(start + 1);
  const typeAt = rest.findIndex((l) => l);
  const typeLine = typeAt >= 0 ? rest[typeAt] : "";
  const category = CATEGORIES.find(([re]) => re.test(typeLine));
  const rarity = typeLine.match(RARITY);
  const desc = [];
  if (category || rarity) {
    if (category) item.equipment_category = { index: category[2], name: category[1], url: `/api/equipment-categories/${category[2]}` };
    if (rarity) item.rarity = { name: title(rarity[1]) };
    item.attunement = /requires attunement/i.test(typeLine);
    const kind = typeLine.split(",")[0].trim();
    if (kind && !RARITY.test(kind)) desc.push(kind);
    rest = rest.slice(typeAt + 1);
  }
  desc.push(...paragraphs(rest));
  if (desc.length) item.desc = desc;
  return item;
}

// --- Spells -------------------------------------------------------------------------------------------------------

const SPELL_LABEL = /^(Casting Time|Range|Components|Duration):\s*(.*)$/i;

/** A spell: its name, its level and school line, the labelled lines, then its text. */
export function parseSpell(text) {
  const lines = blockOf(text);
  const start = firstLine(lines);
  if (start < 0) return { name: "" };
  const spell = { name: nameOf(lines[start]) };
  let i = start + 1;
  while (i < lines.length && !lines[i]) i++;
  const line = lines[i] ?? "";
  const school = (name) => (spell.school = ref("magic-schools", title(name)));
  const classes = (list) => {
    const names = (list ?? "").split(",").map((c) => c.trim()).filter((c) => c && !/^ritual$/i.test(c));
    if (names.length) spell.classes = names.map((c) => ref("classes", title(c)));
  };
  let m;
  if ((m = line.match(/^Level\s+(\d+)\s+(\p{L}+)(?:\s*\(([^)]*)\))?/iu))) {
    spell.level = num(m[1]);
    school(m[2]);
    classes(m[3]);
    i++;
  } else if ((m = line.match(/^(\p{L}+)\s+Cantrip(?:\s*\(([^)]*)\))?/iu))) {
    spell.level = 0;
    school(m[1]);
    classes(m[2]);
    i++;
  } else if ((m = line.match(/^(\d+)(?:st|nd|rd|th)[- ]level\s+(\p{L}+)(\s*\(ritual\))?/iu))) {
    spell.level = num(m[1]);
    school(m[2]);
    if (m[3]) spell.ritual = true;
    i++;
  }

  // The labelled lines; Components may go on over the next lines.
  let label = null;
  for (; i < lines.length; i++) {
    const l = lines[i];
    if (!l) continue;
    const f = l.match(SPELL_LABEL);
    if (f) {
      label = f[1].toLowerCase();
      spell[label] = f[2];
      if (label === "duration") {
        i++;
        break;
      }
    } else if (label === "components") spell.components += ` ${l}`;
    else break;
  }
  if (spell["casting time"] !== undefined) {
    const time = spell["casting time"];
    delete spell["casting time"];
    if (/\bor ritual\b/i.test(time) || /\(ritual\)/i.test(time)) spell.ritual = true;
    spell.casting_time = time.replace(/\s*(?:or ritual|\(ritual\))/i, "").trim();
  }
  if (spell.components !== undefined) {
    const text = spell.components;
    const material = text.match(/\((.*)\)/);
    spell.components = ["V", "S", "M"].filter((c) => new RegExp(`\\b${c}\\b`).test(text.replace(/\(.*\)/, "")));
    if (material) spell.material = material[1].trim();
  }
  if (spell.duration !== undefined && /concentration/i.test(spell.duration)) spell.concentration = true;
  spell.ritual ??= false;
  spell.concentration ??= false;

  const description = [];
  for (const p of paragraphs(lines.slice(i))) {
    const higher = p.match(/^(Using a Higher-Level Spell Slot|At Higher Levels|Cantrip Upgrade)\.\s*(.*)$/i);
    if (higher) spell.higher_level = higher[2];
    else if (spell.higher_level !== undefined) spell.higher_level += `\n\n${p}`;
    else description.push(p);
  }
  if (description.length) spell.description = description.join("\n\n");
  return spell;
}

// --- Chapters -----------------------------------------------------------------------------------------------------

/** A chapter: the first line its name, its text, and a section per heading ("# " lines, from big text in the PDF). */
export function parseChapter(text) {
  const raw = normalize(text).split("\n");
  const start = raw.findIndex((l) => l);
  if (start < 0) return { name: "", desc: "", sections: [] };
  const chapter = { name: nameOf(raw[start].replace(/^#+\s*/, "")), desc: "", sections: [] };
  let target = chapter;
  let body = [];
  const flush = () => {
    target.desc = paragraphs(body).join("\n\n");
    body = [];
  };
  for (const line of raw.slice(start + 1)) {
    if (/^#+\s/.test(line)) {
      flush();
      target = { name: nameOf(line.replace(/^#+\s*/, "")), desc: "" };
      chapter.sections.push(target);
    } else body.push(line);
  }
  flush();
  return chapter;
}

/** What `next` (a parse of everything taken) has that `prev` (the parse before) hadn't: values that are new or
 *  changed, and list items that are new or changed. Only that goes to the form, so what the user removed there stays
 *  removed. */
export function changes(next, prev = {}) {
  const out = {};
  for (const [key, value] of Object.entries(next)) {
    const before = prev[key];
    if (Array.isArray(value) && Array.isArray(before)) {
      const old = new Set(before.map((item) => JSON.stringify(item)));
      const added = value.filter((item) => !old.has(JSON.stringify(item)));
      if (added.length) out[key] = added;
    } else if (JSON.stringify(value) !== JSON.stringify(before)) out[key] = value;
  }
  return out;
}

/** The draft for a kind (`KINDS[].id`). */
export function parseDraft(id, text) {
  return { monster: parseMonster, "magic-item": parseMagicItem, spell: parseSpell, chapter: parseChapter }[id](text);
}

/** A short list of what a draft has, for the panel: [label, value]. */
export function summary(id, draft) {
  const out = [["Name", draft.name || "—"]];
  const count = (list, label) => list?.length && out.push([label, String(list.length)]);
  if (id === "monster") {
    if (draft.type) out.push(["Type", [draft.size, draft.type].filter(Boolean).join(" ")]);
    if (draft.armor_class) out.push(["AC", String(draft.armor_class[0].value)]);
    if (draft.hit_points !== undefined) out.push(["HP", String(draft.hit_points)]);
    if (draft.strength !== undefined) out.push(["Abilities", ABILITIES.map((a) => draft[a]).join(" ")]);
    if (draft.challenge_rating !== undefined) out.push(["CR", String(draft.challenge_rating)]);
    count(draft.special_abilities, "Traits");
    count(draft.actions, "Actions");
    count(draft.bonus_actions, "Bonus actions");
    count(draft.reactions, "Reactions");
    count(draft.legendary_actions, "Legendary actions");
  } else if (id === "magic-item") {
    if (draft.equipment_category) out.push(["Category", draft.equipment_category.name]);
    if (draft.rarity) out.push(["Rarity", draft.rarity.name + (draft.attunement ? ", attunement" : "")]);
    count(draft.desc, "Paragraphs");
  } else if (id === "spell") {
    if (draft.level !== undefined) out.push(["Level", String(draft.level)]);
    if (draft.school) out.push(["School", draft.school.name]);
    if (draft.casting_time) out.push(["Casting time", draft.casting_time]);
    if (draft.range) out.push(["Range", draft.range]);
    if (draft.duration) out.push(["Duration", draft.duration]);
  } else count(draft.sections, "Sections");
  return out;
}
