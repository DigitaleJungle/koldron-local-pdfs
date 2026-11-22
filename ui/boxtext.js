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

  // Items whose baselines are close (half a letter) are one line.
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

  // Body text is the size most letters have; a line clearly larger is a heading.
  const body = median(lines.flatMap((l) => Array(Math.max(1, l.text.length)).fill(l.size)));
  const gaps = lines.slice(1).map((l, i) => l.y - lines[i].y).filter((g) => g > 0 && g < body * 3);
  const step = median(gaps) || body * 1.2;
  const widest = Math.max(...lines.map((l) => l.right), 0);
  const left = Math.min(...lines.map((l) => l.items[0].x), widest);

  const out = [];
  lines.forEach((line, i) => {
    const heading = line.size > body * 1.2;
    const prev = lines[i - 1];
    const ended =
      prev &&
      (line.y - prev.y > step * 1.5 || (/[.!?:]$/.test(prev.text) && prev.right < widest - (widest - left) * 0.2) || heading || prev.size > body * 1.2);
    if (ended && out.at(-1) !== "") out.push("");
    out.push(heading ? `# ${line.text}` : line.text);
  });
  return out.join("\n").trim();
}
