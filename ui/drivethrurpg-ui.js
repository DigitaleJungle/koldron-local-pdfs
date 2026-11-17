// What a DriveThruRPG check or sync shows: its progress line and its report, and a runner a page shows it with (the
// sync is in drivethrurpg.js).
import { el, plural } from "./store.js";
import { Cancelled, sync } from "./drivethrurpg.js";

/** One check or sync at a time for a page: `progress` while it runs (null otherwise), `cancel()` stops it between
 *  files. `render()` runs whenever either changes. */
export function syncRunner(render) {
  const runner = {
    progress: null,
    cancelled: false,
    /** The report, or null when one was running already, it was cancelled early, or it failed (`onError` gets why). */
    async start(folder, mode, onError) {
      if (runner.progress) return null;
      runner.cancelled = false;
      runner.progress = { stage: "start", done: 0, total: 0 };
      render();
      try {
        return await sync(folder, mode, {
          progress: (p) => {
            runner.progress = p;
            render();
          },
          cancelled: () => runner.cancelled,
        });
      } catch (e) {
        if (!(e instanceof Cancelled)) onError(e);
        return null;
      } finally {
        runner.progress = null;
        render();
      }
    },
    cancel() {
      runner.cancelled = true;
      render();
    },
  };
  return runner;
}

const count = new Intl.NumberFormat();

/** The progress line for `{ stage, done, total }`. */
export function syncText({ stage, done, total }) {
  if (stage === "library") return `Reading your DriveThruRPG library (${plural(done, "product")})…`;
  if (stage === "files") return `Checking files ${count.format(done + 1)} of ${count.format(total)}…`;
  if (stage === "download") return `Downloading ${count.format(done + 1)} of ${count.format(total)} from DriveThruRPG…`;
  return "Signing in to DriveThruRPG…";
}

/** The report of a check or sync: a summary, then each list folded away under its title. */
export function reportParts(r) {
  const title = `DriveThruRPG ${r.check ? "check" : "sync"}${r.cancelled ? " (cancelled)" : ""}`;
  const parts = [el("p", { className: "report-title", textContent: title }), el("p", { textContent: `${plural(r.products, "product")}, ${plural(r.files, "PDF")}: ${count.format(r.upToDate)} up to date.` })];
  if (!r.full) parts.push(el("p", { className: "muted", textContent: "Only products changed since the last read were asked for. A full sync reads the whole library." }));
  const list = (heading, items, line) => {
    if (!items.length) return;
    const summary = el("summary", {}, el("span", { className: "subheading", textContent: `${heading} (${count.format(items.length)})` }));
    parts.push(el("details", { className: "accordion" }, summary, el("ul", { className: "settings-list" }, ...items.map((x) => el("li", { textContent: line(x) })))));
  };
  list(r.check ? "Would be downloaded" : "Downloaded", r.new, (x) => x.path);
  list(r.check ? "Would be updated" : "Updated", r.updated, (x) => x.path);
  list("Failed", r.failed, (x) => `${x.path}: ${x.problem}`);
  list("No longer in your DriveThruRPG library (never deleted)", r.gone, (x) => x);
  if (r.check && !r.new.length && !r.updated.length) parts.push(el("p", { textContent: "Everything is up to date." }));
  return parts;
}
