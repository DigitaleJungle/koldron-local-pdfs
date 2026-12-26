// The text inside a box on a PDF page, from pdf.js's text items, as lines: words on one line joined with a space where
// there's a gap, a blank line where a paragraph ends (a wider gap, or a short line ending a sentence), and "# " before a
// line in larger type (a heading).

const median = (values) => {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
};

/** The text without characters that stand for no letter: a font without text for its glyphs (a decorative title)
 *  gives private-use or unassigned code points, shown as boxes. */
export const readable = (s) => s.replace(/[\p{Co}\p{Cn}\uFFFD\u0000-\u0008\u000B-\u001F]/gu, "");

/** The items in reading order, as groups: all of them, or on a page with two columns each column on its own, with what
 *  runs across both (a title) between them. There are two columns when an empty strip near the middle has at least
 *  MIN_ROWS rows of words on both sides, and more than the rows that cross it, and enough rows fill their side (a
 *  table's cells don't). */
// shortcut: two columns only; three columns or a sidebar need a real layout analysis.
const MIN_ROWS = 5;
/** Tried on the SRD's pages: at least SHARE of a column's rows are FILLED of its width or wider. */
const FILLED = 0.7;
const SHARE = 0.3;
function columnGroups(items) {
  const letter = median(items.map((i) => i.h));
  const left = Math.min(...items.map((i) => i.x));
  const span = Math.max(...items.map((i) => i.x + i.w)) - left;
  /** The rows' widths, from their first word to their last. */
  const rows = (list) => {
    const byLine = new Map();
    for (const i of list) {
      const y = Math.round(i.y);
      const [from, to] = byLine.get(y) ?? [i.x, 0];
      byLine.set(y, [Math.min(from, i.x), Math.max(to, i.x + i.w)]);
    }
    return [...byLine.values()].map(([from, to]) => to - from);
  };
  let best = null;
  // The strip is most of a letter wide: more than a space between words.
  for (let x = left + span * 0.35; letter && x <= left + span * 0.65; x += letter / 5) {
    const across = items.filter((i) => i.x < x + letter * 0.4 && i.x + i.w > x - letter * 0.4);
    if (!best || across.length < best.across.length) best = { x, across };
  }
  if (!best) return [items];
  // The rest of a line that crosses the strip goes with it.
  const wide = new Set(items.filter((i) => best.across.some((a) => Math.abs(a.y - i.y) < Math.min(a.h, i.h) / 2)));
  const [before, after] = [true, false].map((side) => items.filter((i) => !wide.has(i) && i.x < best.x === side));
  const [a, b] = [rows(before), rows(after)];
  const least = Math.min(a.length, b.length);
  if (least < MIN_ROWS || rows([...wide]).length >= least) return [items];
  const filled = (widths, side) => {
    const full = Math.max(...side.map((i) => i.x + i.w)) - Math.min(...side.map((i) => i.x));
    return widths.filter((w) => w >= full * FILLED).length >= widths.length * SHARE;
  };
  if (!filled(a, before) || !filled(b, after)) return [items];
  const groups = [];
  let band = null;
  for (const item of items) {
    if (!band || band.wide !== wide.has(item)) groups.push((band = { wide: wide.has(item), left: [], right: [] }));
    (band.wide || item.x < best.x ? band.left : band.right).push(item);
  }
  return groups.flatMap((g) => [g.left, g.right]).filter((g) => g.length);
}

/** Items (sorted by baseline) as lines; ones whose baselines are close (half a letter) are one line. */
function linesOf(inside) {
  const lines = [];
  for (const item of inside) {
    const line = lines.at(-1);
    if (line && Math.abs(line.y - item.y) < Math.min(line.h, item.h) / 2) {
      line.items.push(item);
      line.h = Math.max(line.h, item.h);
    } else lines.push({ y: item.y, h: item.h, items: [item] });
  }
  for (const line of lines) {
    line.items.sort((a, b) => a.x - b.x);
    let text = "";
    let right = null;
    for (const item of line.items) {
      const gap = right === null ? 0 : item.x - right;
      if (text && gap > item.h * 0.15 && !text.endsWith(" ") && !item.str.startsWith(" ")) text += " ";
      text += item.str;
      right = item.x + item.w;
    }
    line.text = text.replace(/\s+/g, " ").trim();
    line.right = right;
    line.size = median(line.items.map((i) => i.h));
  }
  return lines;
}

/** `items`: `{ str, x, y, w, h }` in page units, `y` the baseline from the top. `box`: `{ x0, y0, x1, y1 }` in the
 *  same units. An item is inside when its middle is. */
export function textInBox(items, box) {
  const inside = items
    .map((i) => ({ ...i, str: readable(i.str) }))
    .filter((i) => i.str.trim() && i.h > 0)
    .filter((i) => {
      const cx = i.x + i.w / 2;
      const cy = i.y - i.h / 3;
      return cx >= box.x0 && cx <= box.x1 && cy >= box.y0 && cy <= box.y1;
    })
    .toSorted((a, b) => a.y - b.y || a.x - b.x);

  const groups = columnGroups(inside).map(linesOf);
  const all = groups.flat();
  // Body text is the size most letters have; a line clearly larger is a heading.
  const body = median(all.flatMap((l) => Array(Math.max(1, l.text.length)).fill(l.size)));

  const out = [];
  let prev = null;
  for (const lines of groups) {
    const gaps = lines.slice(1).map((l, i) => l.y - lines[i].y).filter((g) => g > 0 && g < body * 3);
    const step = median(gaps) || body * 1.2;
    const widest = Math.max(...lines.map((l) => l.right));
    const left = Math.min(...lines.map((l) => l.items[0].x));
    lines.forEach((line, i) => {
      const heading = line.size > body * 1.2;
      const sentenceEnds = prev && /[.!?:]$/.test(prev.text);
      // Over to the next column, only a finished sentence ends the paragraph.
      const apart = i ? line.y - prev.y > step * 1.5 || (sentenceEnds && prev.right < widest - (widest - left) * 0.2) : sentenceEnds;
      if (prev && (apart || heading || prev.size > body * 1.2) && out.at(-1) !== "") out.push("");
      out.push(heading ? `# ${line.text}` : line.text);
      prev = line;
    });
  }
  return out.join("\n").trim();
}
