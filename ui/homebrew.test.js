import { describe, expect, it } from "vitest";
import { changes, parseChapter, parseDraft, parseMagicItem, parseMonster, parseSpell, summary, unrecognized, unwrap } from "./homebrew.js";

const dragon2024 = `# Adult Red Dragon
Huge Dragon (Chromatic), Chaotic Evil
AC 19 Initiative +12 (22)
HP 256 (19d12 + 133)
Speed 40 ft., Climb 40 ft., Fly 80 ft.
MOD SAVE MOD SAVE MOD SAVE
Str 27 +8 +8 Dex 10 +0 +6 Con 25 +7 +7
Int 16 +3 +3 Wis 13 +1 +7 Cha 23 +6 +6
Skills Perception +13, Stealth +6
Immunities Fire; Charmed
Senses Blindsight 60 ft., Darkvision 120 ft.,
Passive Perception 23
Languages Common, Draconic
CR 17 (XP 18,000, or 20,000 in lair; PB +6)
Traits
Legendary Resistance (3/Day, or 4/Day in Lair). If the dragon fails a saving throw, it can choose to succeed instead.
Actions
Multiattack. The dragon makes three Rend attacks. It can replace one attack with a use of Spellcasting to cast Scorching Ray.
Rend. Melee Attack Roll: +14, reach 10 ft. Hit: 13 (1d10 + 8) Slashing damage plus 5 (2d4) Fire damage.
Fire Breath (Recharge 5−6). Dexterity Saving Throw: DC 21, each creature in a 60-foot Cone. Failure: 59 (17d6) Fire damage. Suc-
cess: Half damage. If the target is
Bloodied, it falls.
Legendary Actions
Legendary Action Uses: 3 (4 in Lair). Immediately after another creature's turn, the dragon can expend a use to take one of the following actions.
Pounce. The dragon moves up to half its Speed, and it makes one Rend attack.`;

const owlbear2014 = `OWLBEAR
Large monstrosity, unaligned
Armor Class 13 (natural armor)
Hit Points 59 (7d10 + 21)
Speed 40 ft.
STR DEX CON INT WIS CHA
20 (+5) 12 (+1) 17 (+3) 3 (−4) 12 (+1) 7 (−2)
Saving Throws Con +5
Skills Perception +3
Damage Resistances bludgeoning, piercing, and slashing from nonmagical attacks
Senses darkvision 60 ft., passive Perception 13
Languages —
Challenge 3 (700 XP)
Keen Sight and Smell. The owlbear has advantage on Wisdom (Perception) checks that rely on sight or smell.
Actions
Multiattack. The owlbear makes two attacks: one with its beak and one with its claws.
Beak. Melee Weapon Attack: +7 to hit, reach 5 ft., one creature. Hit: 10 (1d10 + 5) piercing damage.`;

describe("monsters", () => {
  it("reads a 2024 stat block into the pack's fields", () => {
    const m = parseMonster(dragon2024);
    expect(m).toMatchObject({
      name: "Adult Red Dragon",
      size: "Huge",
      type: "dragon (chromatic)",
      alignment: "chaotic evil",
      armor_class: [{ value: 19 }],
      hit_points: 256,
      hit_dice: "19d12",
      hit_points_roll: "19d12 + 133",
      speed: { walk: "40 ft.", climb: "40 ft.", fly: "80 ft." },
      strength: 27,
      charisma: 23,
      damage_immunities: ["fire"],
      condition_immunities: [{ index: "charmed", name: "Charmed", url: "/api/conditions/charmed" }],
      senses: { blindsight: "60 ft.", darkvision: "120 ft.", passive_perception: 23 },
      languages: "Common, Draconic",
      challenge_rating: 17,
      xp: 18000,
      proficiency_bonus: 6,
    });
    // A save that differs from the modifier is a proficiency, as are the skills.
    expect(m.proficiencies.map((p) => [p.proficiency.index, p.value])).toEqual([
      ["saving-throw-dex", 6],
      ["saving-throw-wis", 7],
      ["skill-perception", 13],
      ["skill-stealth", 6],
    ]);
    expect(m.special_abilities).toEqual([{ name: "Legendary Resistance (3/Day, or 4/Day in Lair)", desc: "If the dragon fails a saving throw, it can choose to succeed instead." }]);
    expect(m.actions.map((a) => a.name)).toEqual(["Multiattack", "Rend", "Fire Breath (Recharge 5-6)"]);
    // A word broken over two lines is joined; a capitalised word at a wrapped line's start isn't a new action.
    expect(m.actions[2].desc).toContain("Success: Half damage. If the target is Bloodied, it falls.");
    expect(m.legendary_actions.map((a) => a.name)).toEqual(["Legendary Action Uses", "Pounce"]);
  });

  it("reads a 2014 stat block, its traits without a heading", () => {
    const m = parseMonster(owlbear2014);
    expect(m).toMatchObject({
      name: "Owlbear",
      size: "Large",
      type: "monstrosity",
      alignment: "unaligned",
      armor_class: [{ value: 13 }],
      hit_points: 59,
      speed: { walk: "40 ft." },
      strength: 20,
      intelligence: 3,
      charisma: 7,
      damage_resistances: ["bludgeoning", "piercing", "slashing"],
      senses: { darkvision: "60 ft.", passive_perception: 13 },
      challenge_rating: 3,
      xp: 700,
    });
    expect(m.proficiencies.map((p) => p.proficiency.index)).toEqual(["saving-throw-con", "skill-perception"]);
    expect(m.special_abilities.map((a) => a.name)).toEqual(["Keen Sight and Smell"]);
    expect(m.actions.map((a) => a.name)).toEqual(["Multiattack", "Beak"]);
  });

  it("leaves the name empty when the PDF has no text for it, and stops at the next heading", () => {
    const m = parseMonster(`Large beast, unaligned
Armor Class 10
Hit Points 19 (3d10 + 3)
Speed 40 ft.

STR DEX CON INT WIS CHA
18 (+4) 10 (+0) 12 (+1) 2 (-4) 11 (+0) 7 (-2)
Senses passive Perception 10
Languages --
Challenge 1/4 (50 XP)
Proficiency Bonus +2.

# ACTIONS

Kick. Melee Weapon Attack: +6 to hit, reach 5 ft.,
one target. Hit: 9 (2d4 + 4) bludgeoning damage.

# ON THE ROAD

The road winds on for days.`);
    expect(m).toMatchObject({ name: "", size: "Large", type: "beast", alignment: "unaligned", armor_class: [{ value: 10 }], hit_points: 19, strength: 18, challenge_rating: 0.25, xp: 50, proficiency_bonus: 2 });
    expect(m.actions).toEqual([{ name: "Kick", desc: "Melee Weapon Attack: +6 to hit, reach 5 ft., one target. Hit: 9 (2d4 + 4) bludgeoning damage." }]);
    expect(parseSpell("# Zap\nLevel 1 Evocation\nCasting Time: Action\nDuration: Instantaneous\nA spark.\n# Zop\nLevel 2 Evocation").description).toBe("A spark.");
  });

  it("keeps a name that starts with a size word", () => {
    expect(parseMonster("Tiny Servant\nTiny construct, unaligned\nArmor Class 15")).toMatchObject({ name: "Tiny Servant", size: "Tiny", type: "construct", armor_class: [{ value: 15 }] });
  });

  it("puts what follows \"Description:\" in the description, up to the next section", () => {
    const m = parseMonster(`Kelrena
Medium humanoid, neutral
Armor Class 14
Description: Kelrena guards the village.
She avoids combat.

She reports to the druids.
Actions
Staff. Melee Weapon Attack: +3 to hit, reach 5 ft.`);
    expect(m.description).toBe("Kelrena guards the village. She avoids combat.\n\nShe reports to the druids.");
    expect(m.actions.map((a) => a.name)).toEqual(["Staff"]);
    expect(unrecognized("monster", "Kelrena\nMedium humanoid, neutral\nDescription: Lore.")).toEqual([]);
    expect(parseMonster("Kelrena\nMedium humanoid, neutral\n# Description\nLore here.").description).toBe("Lore here.");
  });

  it("puts text it doesn't recognise in the description, in reading order, and says which", () => {
    const text = `Kelrena
Medium humanoid, neutral
A druid of the Blue Goddess.
Armor Class 14
Description: She guards the village.
Actions
Staff. Melee Weapon Attack: +3 to hit, reach 5 ft.
Reactions
she sometimes flees`;
    expect(parseMonster(text).description).toBe("A druid of the Blue Goddess.\n\nShe guards the village.\n\nshe sometimes flees");
    expect(parseMonster(text).reactions).toBeUndefined();
    expect(unrecognized("monster", text)).toEqual(["A druid of the Blue Goddess.", "she sometimes flees"]);
    expect(unrecognized("monster", dragon2024)).toEqual([]);
    expect(unrecognized("monster", owlbear2014)).toEqual([]);
    expect(unrecognized("spell", "anything")).toEqual([]);
  });

  it("keeps a fraction CR and never fails on text that isn't a stat block", () => {
    expect(parseMonster("Goblin\nSmall humanoid, neutral evil\nChallenge 1/4 (50 XP)").challenge_rating).toBe(0.25);
    expect(parseMonster("")).toEqual({ name: "" });
    expect(parseMonster("Just some words.\nAnd more.").name).toBe("Just some words.");
  });
});

describe("magic items", () => {
  it("reads the type line: category, rarity and attunement", () => {
    const item = parseMagicItem("Flame Tongue\nWeapon (Any Melee Weapon), Rare (Requires Attunement)\nWhile holding this magic weapon, you can take a\nBonus Action.\n\nThe flames last until you drop it.");
    expect(item).toEqual({
      name: "Flame Tongue",
      equipment_category: { index: "weapons", name: "Weapons", url: "/api/equipment-categories/weapons" },
      rarity: { name: "Rare" },
      attunement: true,
      desc: ["Weapon (Any Melee Weapon)", "While holding this magic weapon, you can take a Bonus Action.", "The flames last until you drop it."],
    });
    expect(parseMagicItem("Bag of Holding\nWondrous item, uncommon\nThis bag has room.")).toMatchObject({ rarity: { name: "Uncommon" }, attunement: false, desc: ["Wondrous item", "This bag has room."] });
  });
});

describe("spells", () => {
  it("reads a 2024 spell", () => {
    const s = parseSpell(`Fireball
Level 3 Evocation (Sorcerer, Wizard)
Casting Time: Action
Range: 150 feet
Components: V, S, M (a ball of bat guano and
sulfur)
Duration: Instantaneous
A bright streak flashes from you to a point you choose within range.

Flammable objects in the area start burning.

Using a Higher-Level Spell Slot. The damage increases by 1d6 for each spell slot level above 3.`);
    expect(s).toEqual({
      name: "Fireball",
      level: 3,
      school: { index: "evocation", name: "Evocation", url: "/api/magic-schools/evocation" },
      classes: [
        { index: "sorcerer", name: "Sorcerer", url: "/api/classes/sorcerer" },
        { index: "wizard", name: "Wizard", url: "/api/classes/wizard" },
      ],
      casting_time: "Action",
      range: "150 feet",
      components: ["V", "S", "M"],
      material: "a ball of bat guano and sulfur",
      duration: "Instantaneous",
      ritual: false,
      concentration: false,
      description: "A bright streak flashes from you to a point you choose within range.\n\nFlammable objects in the area start burning.",
      higher_level: "The damage increases by 1d6 for each spell slot level above 3.",
    });
  });

  it("reads 2014's level line, a ritual, a cantrip and concentration", () => {
    const s = parseSpell("Detect Magic\n1st-level divination (ritual)\nCasting Time: 1 action\nRange: Self\nComponents: V, S\nDuration: Concentration, up to 10 minutes\nYou sense magic.");
    expect(s).toMatchObject({ level: 1, school: { name: "Divination" }, ritual: true, concentration: true, components: ["V", "S"], description: "You sense magic." });
    expect(parseSpell("Fire Bolt\nEvocation Cantrip (Sorcerer, Wizard)\nCasting Time: Action")).toMatchObject({ level: 0, school: { index: "evocation" } });
    expect(parseSpell("Alarm\nLevel 1 Abjuration (Ranger, Wizard)\nCasting Time: 1 minute or Ritual")).toMatchObject({ casting_time: "1 minute", ritual: true });
  });
});

describe("chapters", () => {
  it("makes a section of each heading, and paragraphs of the rest", () => {
    expect(parseChapter("# The Sunken Keep\nThe keep lies\nunder the lake.\n\nNobody returns.\n# Entrance\nA broken gate.")).toEqual({
      name: "The Sunken Keep",
      desc: "The keep lies under the lake.\n\nNobody returns.",
      sections: [{ name: "Entrance", desc: "A broken gate." }],
    });
  });
});

describe("changes", () => {
  it("sends only what's new or changed since the last parse", () => {
    const prev = { name: "Owlbear", hit_points: 59, actions: [{ name: "Beak", desc: "Hit" }, { name: "Claws", desc: "Hit" }] };
    const next = { name: "Owlbear", hit_points: 59, armor_class: [{ value: 13 }], actions: [{ name: "Beak", desc: "Hit" }, { name: "Claws", desc: "Hit: 14" }, { name: "Roar", desc: "Loud" }] };
    expect(changes(next, prev)).toEqual({ armor_class: [{ value: 13 }], actions: [{ name: "Claws", desc: "Hit: 14" }, { name: "Roar", desc: "Loud" }] });
    expect(changes(prev, prev)).toEqual({});
    expect(changes(prev)).toEqual(prev);
  });
});

describe("helpers", () => {
  it("unwraps lines, joining broken words and keeping list items apart", () => {
    expect(unwrap(["A long sen-", "tence ends.", "• first", "• second"])).toBe("A long sentence ends.\n- first\n- second");
  });

  it("drafts each kind and lists what it found", () => {
    expect(parseDraft("chapter", "Lore").name).toBe("Lore");
    expect(summary("monster", parseMonster(owlbear2014))).toEqual([
      ["Name", "Owlbear"],
      ["Type", "Large monstrosity"],
      ["AC", "13"],
      ["HP", "59"],
      ["Abilities", "20 12 17 3 12 7"],
      ["CR", "3"],
      ["Traits", "1"],
      ["Actions", "2"],
    ]);
  });
});
