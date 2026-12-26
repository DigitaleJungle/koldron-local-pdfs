// DriveThruRPG: keeps a folder in step with the DM's own DriveThruRPG purchases (their own files, with their own
// application key), as the official DriveThruRPG app files them: <folder>/<publisher>/<product>/<file>. Only PDFs.
// A port of Masters Companion's DriveThruRPG sync. DriveThruRPG doesn't document this connection; it asks what the
// official app asks. The pure parts are tested in drivethrurpg.test.js.
import { call } from "./koldron.js";

const API = "https://api.drivethrurpg.com/api/vBeta/";
/** The application key, in the system keychain (secrets.*). */
export const KEY_SECRET = "drivethrurpg-application-key";
/** What a sync remembers between runs: the library as last read, and checksums of files on disk. */
const STATE_FILE = "drivethrurpg.json";
/** Says a sync is running (the Library tab's and Settings' pages can each start one): `{ at }`, renewed while it runs. */
const RUNNING_FILE = "drivethrurpg-running.json";
const RUNNING_RENEW_MS = 20_000;
/** A page closed mid-sync stops renewing it: older than this, it's left over. */
const RUNNING_STALE_MS = 60_000;
const PAGE_SIZE = 50;
/** DriveThruRPG's own store; the official app asks for this one. */
const SITE_ID = "10";
/** How long to wait for DriveThruRPG to prepare one file (checked every 2 seconds). */
const PREPARE_TRIES = 60;
/** A quick read asks from a day before the last one, so a clock that's off or a slow update isn't missed. */
const QUICK_MARGIN_MS = 24 * 60 * 60 * 1000;

// --- The library, as DriveThruRPG lists it (pure) -------------------------------------------------------------------

/** A number or a string, as text (the API isn't consistent about ids). */
const text = (v) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : null);

/** The few HTML entities names come with. */
const unescape = (s) =>
  s.replaceAll("&quot;", '"').replaceAll("&#39;", "'").replaceAll("&#039;", "'").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");

/** The publishers a JSON:API page includes, by id. */
function includedPublishers(page) {
  const found = new Map();
  for (const r of Array.isArray(page?.included) ? page.included : []) {
    if (typeof r?.type === "string" && !r.type.toLowerCase().includes("publisher")) continue;
    const name = r?.attributes?.name ?? r?.name;
    const id = text(r?.id);
    if (typeof name === "string" && id !== null) found.set(id, name);
  }
  return found;
}

/** A product's publisher: a name, an object with a name, or a publisher record the page includes. "Others" when
 *  there's none, as the official app files them. */
function publisherOf(v, a, publishers) {
  const direct = typeof a.publisher === "string" ? a.publisher : typeof a.publisher?.name === "string" ? a.publisher.name : null;
  const id = text(a.publisherId) ?? text(a.publisher?.id) ?? text(v?.relationships?.publisher?.data?.id);
  const name = unescape((direct ?? (id !== null ? publishers.get(id) : null) ?? "").trim());
  return name || "Others";
}

function productFrom(v, publishers) {
  // JSON:API pages put the fields under "attributes"; the plain list has them at the top.
  const a = v?.attributes ?? v;
  const id = text(a?.orderProductId) ?? text(v?.id);
  if (typeof a?.name !== "string" || id === null) return null;
  const files = (Array.isArray(a.files) ? a.files : []).flatMap((f) => {
    if (!Number.isSafeInteger(f?.index) || typeof f?.filename !== "string") return [];
    // ISO dates sort as text.
    const checksums = Array.isArray(f.checksums) ? f.checksums : [];
    const newest = checksums.reduce((best, c) => (!best || String(c?.checksumDate ?? "") > String(best.checksumDate ?? "") ? c : best), null);
    const md5 = typeof newest?.checksum === "string" && newest.checksum ? newest.checksum.toLowerCase() : null;
    return [{ index: f.index, filename: f.filename.trim(), md5 }];
  });
  return { name: unescape(a.name.trim()), publisher: publisherOf(v, a, publishers), orderProductId: id, files };
}

/** One page of the library: a plain list, or a JSON:API page with the list in "data". */
export function productsFrom(page) {
  const list = Array.isArray(page) ? page : Array.isArray(page?.data) ? page.data : [];
  const publishers = includedPublishers(page);
  return list.map((v) => productFrom(v, publishers)).filter(Boolean);
}

/** The remembered library with the changed products put in (by order id), new ones added. */
export function mergeLibrary(known, changed) {
  const merged = [...known];
  for (const product of changed) {
    const i = merged.findIndex((p) => p.orderProductId === product.orderProductId);
    if (i >= 0) merged[i] = product;
    else merged.push(product);
  }
  return merged;
}

// --- Where files go (pure) ------------------------------------------------------------------------------------------

/** A folder or file name as the official app writes it: characters Windows doesn't allow, and #, become _; trailing
 *  dots and spaces (which Windows drops) go. Never empty, never "." or "..", never a path. */
export function clean(part) {
  const swapped = [...part].map((c) => ('<>:"/\\|?*#'.includes(c) || c.charCodeAt(0) < 32 ? "_" : c)).join("");
  const trimmed = swapped.trim().replace(/[. ]+$/, "");
  return trimmed || "_";
}

export const officialPath = (product, file) => `${clean(product.publisher)}/${clean(product.name)}/${clean(file.filename)}`;
export const isPdf = (name) => /\.pdf$/i.test(name);

/** What to do for each PDF of the library: "new" (not there), "update" (there, but DriveThruRPG has another version)
 *  or "upToDate". `localOf(path)` is the file at that path, `{ md5, listed }`, or null when it isn't there: its own
 *  checksum, and the checksum DriveThruRPG listed when this sync downloaded it. A download is stamped with the buyer's
 *  name, so its own checksum never matches the listed one: a file downloaded for the listed version is current. A path
 *  two library files share is done once. */
export function plan(products, localOf) {
  const seen = new Set();
  const steps = [];
  for (const product of products) {
    for (const file of product.files) {
      const path = officialPath(product, file);
      if (!isPdf(file.filename) || seen.has(path.toLowerCase())) continue;
      seen.add(path.toLowerCase());
      const local = localOf(path);
      const current = !file.md5 || local?.md5 === file.md5 || local?.listed === file.md5;
      const step = local === null ? "new" : current ? "upToDate" : "update";
      steps.push({ product, file, path, step });
    }
  }
  return steps;
}

/** PDFs in the folder that the library doesn't have (any more). Never deleted by a sync. */
export function gone(onDisk, steps) {
  const planned = new Set(steps.map((s) => s.path.toLowerCase()));
  return onDisk.filter((path) => isPdf(path) && !planned.has(path.toLowerCase())).sort();
}

/** The download address in a prepare (or check) answer once the file is ready; null while it's still being prepared.
 *  The fields can sit in a "message" object, a JSON:API "data" (with "attributes"), or at the top. */
export function readyUrl(answer) {
  const data = Array.isArray(answer?.data) ? answer.data[0] : answer?.data;
  const places = [answer?.message, data?.attributes, data, answer?.attributes, answer];
  const message = places.find((p) => p && typeof p === "object" && ("status" in p || "url" in p)) ?? answer ?? {};
  const status = typeof message.status === "string" ? message.status : "";
  if (status.startsWith("Preparing")) return null;
  if (typeof message.url === "string" && message.url.startsWith("https://")) return message.url;
  throw new Error(`DriveThruRPG gave no download address${status ? ` (${status})` : ""}.`);
}

// --- Talking to DriveThruRPG ----------------------------------------------------------------------------------------

const json = (bytes) => JSON.parse(new TextDecoder().decode(bytes));
const refused = (e) => /http status: (401|403)\b/.test(String(e?.message ?? e));
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** A refused key, which stops a sync. Only signing in can say so: elsewhere a refusal is about one file. */
export class KeyRefused extends Error {
  constructor() {
    super("DriveThruRPG refused the application key.");
  }
}

/** Signs in with the application key; the token goes in each request's Authorization header. */
async function signIn(applicationKey) {
  let answer;
  try {
    answer = json(await call("net.fetch", `${API}auth_key?${new URLSearchParams({ applicationKey })}`, { method: "POST" }));
  } catch (e) {
    throw refused(e) ? new KeyRefused() : e;
  }
  if (typeof answer?.token !== "string") throw new KeyRefused();
  return answer.token;
}

/** Checks an application key with DriveThruRPG (before it's saved). */
export const checkKey = (applicationKey) => signIn(applicationKey).then(() => {});

class Session {
  constructor(applicationKey, token) {
    this.applicationKey = applicationKey;
    this.token = token;
  }

  /** A GET to the API; a token that ran out during a long sync is renewed once. */
  async get(path, query) {
    for (let attempt = 0; ; attempt++) {
      // The token as it comes, as the official app sends it (with "Bearer " DriveThruRPG answers 401).
      try {
        return json(await call("net.fetch", `${API}${path}?${new URLSearchParams(query)}`, { headers: { Authorization: this.token } }));
      } catch (e) {
        if (attempt > 0 || !refused(e)) throw e;
        this.token = await signIn(this.applicationKey);
      }
    }
  }

  /** The library, or with `since` (ms) only the products changed since then, as the official app refreshes. */
  async library(since, cancelled, progress) {
    const products = [];
    for (let page = 1; ; page++) {
      if (cancelled()) throw new Cancelled();
      const query = { library: "1", archived: "0", getChecksum: "1", getFilters: "0", page: String(page), pageSize: String(PAGE_SIZE) };
      if (since !== null) query["updatedDate[after]"] = new Date(since).toISOString().replace(/\.\d{3}Z$/, "Z");
      const found = productsFrom(await this.get("order_products", query));
      if (!found.length) return products;
      products.push(...found);
      progress(products.length);
    }
  }

  /** Asks DriveThruRPG to prepare one file and waits until it gives the address to download it from. */
  async downloadUrl(product, file, cancelled) {
    const query = { siteId: SITE_ID, index: String(file.index), getChecksum: "1" };
    let answer = await this.get(`order_products/${product.orderProductId}/prepare`, query);
    for (let i = 0; i < PREPARE_TRIES; i++) {
      if (cancelled()) throw new Cancelled();
      const url = readyUrl(answer);
      if (url) return url;
      await sleep(2000);
      answer = await this.get(`order_products/${product.orderProductId}/check`, query);
    }
    throw new Error("DriveThruRPG took too long to prepare the file.");
  }
}

/** Test: signs in with the saved key, then has DriveThruRPG prepare the first PDF on the library's first page and
 *  asks for its first byte only, through every redirect the real download takes, so a refused key, a file DriveThruRPG
 *  won't prepare or a download host the addon may not reach shows up. The PDF's name, or null when that page has no
 *  PDF (only the key was tried). */
export async function testConnection() {
  const applicationKey = await call("secrets.get", KEY_SECRET);
  if (!applicationKey) throw new Error("Save your DriveThruRPG application key first.");
  const session = new Session(applicationKey, await signIn(applicationKey));
  const query = { library: "1", archived: "0", getChecksum: "0", getFilters: "0", page: "1", pageSize: String(PAGE_SIZE) };
  const product = productsFrom(await session.get("order_products", query)).find((p) => p.files.some((f) => isPdf(f.filename)));
  if (!product) return null;
  const file = product.files.find((f) => isPdf(f.filename));
  try {
    await call("net.fetch", await session.downloadUrl(product, file, () => false), { headers: { Range: "bytes=0-0" } });
  } catch (e) {
    // A server that ignores Range sends the whole file; past net.fetch's size limit it did answer, which is enough.
    if (!/larger than/i.test(String(e?.message ?? e))) throw e;
  }
  return file.filename;
}

export class Cancelled extends Error {
  constructor() {
    super("The sync was cancelled.");
  }
}

// --- The sync -------------------------------------------------------------------------------------------------------

async function loadState() {
  try {
    const bytes = await call("storage.getFile", STATE_FILE);
    const saved = bytes ? json(bytes) : null;
    return { library: Array.isArray(saved?.library) ? saved.library : [], readAt: Number(saved?.readAt) || 0, hashes: saved?.hashes && typeof saved.hashes === "object" ? saved.hashes : {} };
  } catch {
    return { library: [], readAt: 0, hashes: {} }; // a damaged state only means a full read and checksums again
  }
}

const saveState = (state) => call("storage.putFile", STATE_FILE, new TextEncoder().encode(JSON.stringify(state)).buffer);

/** Notes that a sync runs, until the returned function is called; throws while another one runs. Two at once would
 *  download the same files into the same partial files. */
// shortcut: read, then write, so two syncs started in the same instant can both pass; good enough for a person's clicks.
async function markRunning() {
  const bytes = await call("storage.getFile", RUNNING_FILE).catch(() => null);
  let at = 0;
  try {
    at = bytes ? Number(json(bytes)?.at) || 0 : 0;
  } catch {
    // unreadable: left over
  }
  if (Date.now() - at < RUNNING_STALE_MS) throw new Error("A DriveThruRPG sync is already running.");
  const renew = () => call("storage.putFile", RUNNING_FILE, new TextEncoder().encode(JSON.stringify({ at: Date.now() })).buffer).catch(() => {});
  await renew();
  const timer = setInterval(renew, RUNNING_RENEW_MS);
  return () => {
    clearInterval(timer);
    return call("storage.deleteFile", RUNNING_FILE).catch(() => {});
  };
}

/**
 * Check, quick sync or full sync (`mode`: "check" | "quick" | "full") of the folder `folder` (id). `progress({ stage,
 * done, total })`: "library" (reading the library), "files" (checksums of files on disk) or "download". `cancelled()`
 * stops it between files; what happened until then is reported. A refused key throws; one file failing doesn't.
 */
export async function sync(folder, mode, options = {}) {
  const applicationKey = await call("secrets.get", KEY_SECRET);
  if (!applicationKey) throw new Error("Save your DriveThruRPG application key first (Settings → Integrations).");
  const done = await markRunning();
  try {
    return await run(folder, mode, applicationKey, options);
  } finally {
    await done();
  }
}

async function run(folder, mode, applicationKey, { progress = () => {}, cancelled = () => false }) {
  const state = await loadState();
  const session = new Session(applicationKey, await signIn(applicationKey));
  // A full read sees everything, removed products too; a quick one only what changed since the last read.
  const full = mode === "full" || state.library.length === 0;
  const started = Date.now();
  const onLibrary = (n) => progress({ stage: "library", done: n, total: 0 });
  const products = full ? await session.library(null, cancelled, onLibrary) : mergeLibrary(state.library, await session.library(state.readAt - QUICK_MARGIN_MS, cancelled, onLibrary));
  state.library = products;
  state.readAt = started;

  // Checksums of the files already at their paths, remembered while their size and date don't change.
  // By lower-case path: Windows and macOS keep a folder's first capitals, whatever DriveThruRPG writes later.
  const byPath = (files) => new Map(files.map((f) => [f.path.toLowerCase(), f]));
  const onDisk = byPath(await call("folders.scan", folder));
  const wanted = plan(products, () => null).filter((s) => onDisk.has(s.path.toLowerCase()));
  const hashes = {};
  for (const [i, s] of wanted.entries()) {
    if (cancelled()) throw new Cancelled();
    progress({ stage: "files", done: i, total: wanted.length });
    const { path, size, modified } = onDisk.get(s.path.toLowerCase());
    const known = state.hashes[s.path];
    const md5 = known?.size === size && known?.modified === modified ? known.md5 : await call("folders.hash", folder, path);
    // What it was downloaded for stays when the file changes (notes added to it), so it isn't replaced until
    // DriveThruRPG lists another version. A file without one (from the official app, or from before this was kept)
    // counts as the version listed now: a stamped copy never matches its listed checksum, so it would be replaced.
    hashes[s.path] = { size, modified, md5, listed: known?.listed ?? s.file.md5 };
  }
  state.hashes = hashes;
  const steps = plan(products, (path) => hashes[path] ?? null);

  const report = { check: mode === "check", full, cancelled: false, products: products.length, files: steps.length, upToDate: 0, new: [], updated: [], failed: [], gone: gone([...onDisk.values()].map((f) => f.path), steps) };
  const downloads = steps.filter((s) => s.step !== "upToDate");
  report.upToDate = steps.length - downloads.length;
  const downloaded = new Map(); // path → { md5, listed }
  try {
    await download(downloads, report, downloaded, session, folder, progress, cancelled);
  } finally {
    // What was downloaded is kept even when the sync stops early (a refused key), so it isn't downloaded again. With
    // its new size and date; without them (the folder couldn't be read) its checksum is simply read again next time.
    if (downloaded.size) {
      const after = byPath(await call("folders.scan", folder).catch(() => []));
      for (const [path, d] of downloaded) {
        const file = after.get(path.toLowerCase());
        state.hashes[path] = { size: file?.size, modified: file?.modified, ...d };
      }
    }
    await saveState(state);
  }
  return report;
}

async function download(downloads, report, downloaded, session, folder, progress, cancelled) {
  for (const [i, s] of downloads.entries()) {
    const entry = { path: s.path, product: s.product.name };
    const list = s.step === "new" ? report.new : report.updated;
    if (report.check) {
      list.push(entry);
      continue;
    }
    if (cancelled()) {
      report.cancelled = true;
      break;
    }
    progress({ stage: "download", done: i, total: downloads.length });
    try {
      const url = await session.downloadUrl(s.product, s.file, cancelled);
      // Not checked against the listed checksum, which the stamped download never matches; remembered with it instead.
      downloaded.set(s.path, { md5: await call("folders.download", folder, s.path, url), listed: s.file.md5 });
      list.push(entry);
    } catch (e) {
      if (e instanceof Cancelled) {
        report.cancelled = true;
        break;
      }
      if (e instanceof KeyRefused) throw e; // signing in again failed; a refused file only fails itself
      report.failed.push({ ...entry, problem: String(e?.message ?? e) });
    }
  }
}
