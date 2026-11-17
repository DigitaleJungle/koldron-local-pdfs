/**
 * Selecting like Windows Explorer, as pdf-tag-simple (and Masters Companion): a click selects or deselects one PDF and
 * makes it the anchor; a Shift+click sets every PDF from the anchor to it (in the shown order) the way the anchor went.
 * A next Shift+click first undoes the last range, so it can grow or shrink; Shift+clicking the same end again just
 * undoes it. A range only counts the PDFs it changed, so undoing it leaves the ones picked by hand alone.
 * `selection` is a Set (has/add/delete). Tested in rangeSelect.test.js.
 */
export function rangeSelector() {
  let anchor = null;
  let anchorSelects = true;
  let range = [];
  let rangeEnd = null;
  const set = (selection, key, on) => (on ? selection.add(key) : selection.delete(key));

  return function click(key, shift, order, selection) {
    const at = order.indexOf(key);
    const from = anchor === null ? -1 : order.indexOf(anchor);
    if (shift && from >= 0 && at >= 0) {
      const sameEnd = rangeEnd === key;
      for (const k of range) set(selection, k, !anchorSelects);
      range = [];
      rangeEnd = null;
      if (!sameEnd) {
        const [first, last] = from < at ? [from, at] : [at, from];
        range = order.slice(first, last + 1).filter((k) => selection.has(k) !== anchorSelects);
        for (const k of range) set(selection, k, anchorSelects);
        rangeEnd = key;
      }
      return;
    }
    range = [];
    rangeEnd = null;
    anchorSelects = !selection.has(key);
    set(selection, key, anchorSelects);
    anchor = key;
  };
}
