/**
 * Private CMS store in cms-data/ (git-ignored, never deployed).
 *
 *   insights/<id>.json          one record per insight: draft + published copy
 *   versions/<id>/<stamp>.json  snapshots for version history
 *   trash/<id>.json             deleted records, kept for recovery
 *   services.json               PS_SERVICES as imported
 *   state.json                  bookkeeping (hash of the last generated catalog)
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { ROOT } = require("./catalog");

const DATA = process.env.CMS_DATA_DIR ? path.resolve(process.env.CMS_DATA_DIR) : path.join(ROOT, "cms-data");
const DIRS = {
  insights: path.join(DATA, "insights"),
  versions: path.join(DATA, "versions"),
  trash: path.join(DATA, "trash"),
};
const ID_PATTERN = /^in_[a-f0-9]{10}$/;
const VERSION_PATTERN = /^[0-9]{8}T[0-9]{9}Z-[a-z]+-[a-f0-9]{4}$/;

class StoreError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

function ensureDirs() {
  for (const dir of Object.values(DIRS)) fs.mkdirSync(dir, { recursive: true });
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    if (err.code === "ENOENT") return fallback;
    throw err;
  }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + "." + process.pid + "." + crypto.randomBytes(3).toString("hex") + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n");
  fs.renameSync(tmp, file);
}

function now() {
  return new Date().toISOString();
}

function checkId(id) {
  if (!ID_PATTERN.test(String(id))) throw new StoreError(400, "Invalid insight id");
  return id;
}

function recordFile(id) {
  return path.join(DIRS.insights, checkId(id) + ".json");
}

function newId() {
  return "in_" + crypto.randomBytes(5).toString("hex");
}

function sameContent(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Content with empty optional fields removed, so editor scaffolding does not count as a change. */
function comparable(value) {
  if (Array.isArray(value)) {
    const items = value.map(comparable).filter((item) => item !== undefined);
    return items.length ? items : undefined;
  }
  if (value && typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      const next = comparable(value[key]);
      if (next !== undefined) out[key] = next;
    }
    return Object.keys(out).length ? out : undefined;
  }
  return value === "" || value === null || value === false ? undefined : value;
}

function statusOf(record) {
  if (!record.published) return "draft";
  return sameContent(comparable(record.draft), comparable(record.published)) ? "published" : "changed";
}

function listRecords() {
  ensureDirs();
  return fs.readdirSync(DIRS.insights)
    .filter((name) => name.endsWith(".json"))
    .map((name) => readJson(path.join(DIRS.insights, name)))
    .filter((record) => record && ID_PATTERN.test(record.id))
    .sort((a, b) => a.order - b.order);
}

function getRecord(id) {
  const record = readJson(recordFile(id), null);
  if (!record) throw new StoreError(404, "Insight not found");
  return record;
}

function saveRecord(record) {
  writeJson(recordFile(record.id), record);
  return record;
}

function nextOrder() {
  return listRecords().reduce((max, record) => Math.max(max, record.order), -1) + 1;
}

function createRecord(content, fields) {
  ensureDirs();
  const stamp = now();
  const record = Object.assign({
    id: newId(),
    order: nextOrder(),
    revision: 1,
    createdAt: stamp,
    updatedAt: stamp,
    publishedAt: null,
    published: null,
    slugHistory: [],
  }, fields || {}, { draft: content });
  return saveRecord(record);
}

/** Saves a draft, refusing if someone saved a newer revision in the meantime. */
function updateDraft(id, content, baseRevision) {
  const record = getRecord(id);
  if (Number(baseRevision) !== record.revision) {
    throw new StoreError(409, "This insight was changed elsewhere. Reload to get the latest draft.", {
      revision: record.revision,
    });
  }
  if (sameContent(record.draft, content)) return record;
  record.draft = content;
  record.revision += 1;
  record.updatedAt = now();
  return saveRecord(record);
}

function versionId(kind) {
  const stamp = new Date().toISOString().replace(/[-:.]/g, "");
  return stamp + "-" + kind + "-" + crypto.randomBytes(2).toString("hex");
}

function addVersion(id, kind, content, note) {
  checkId(id);
  const vid = versionId(kind);
  const entry = { id: vid, insightId: id, kind, note: note || "", createdAt: now(), content };
  writeJson(path.join(DIRS.versions, id, vid + ".json"), entry);
  return entry;
}

function listVersions(id) {
  const dir = path.join(DIRS.versions, checkId(id));
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .map((name) => readJson(path.join(dir, name)))
    .filter(Boolean)
    .map(({ content, ...meta }) => Object.assign(meta, { title: content && content.title }))
    .sort((a, b) => (a.id < b.id ? 1 : -1));
}

function getVersion(id, vid) {
  if (!VERSION_PATTERN.test(String(vid))) throw new StoreError(400, "Invalid version id");
  const entry = readJson(path.join(DIRS.versions, checkId(id), vid + ".json"), null);
  if (!entry) throw new StoreError(404, "Version not found");
  return entry;
}

/** Moves a record to trash/ rather than deleting it outright. */
function trashRecord(id) {
  const record = getRecord(id);
  record.trashedAt = now();
  writeJson(path.join(DIRS.trash, id + ".json"), record);
  fs.unlinkSync(recordFile(id));
  return record;
}

function readServices() {
  return readJson(path.join(DATA, "services.json"), {});
}

function writeServices(services) {
  writeJson(path.join(DATA, "services.json"), services);
}

function readState() {
  return readJson(path.join(DATA, "state.json"), {});
}

function writeState(patch) {
  const state = Object.assign(readState(), patch);
  writeJson(path.join(DATA, "state.json"), state);
  return state;
}

function hasRecords() {
  return fs.existsSync(DIRS.insights) && fs.readdirSync(DIRS.insights).some((name) => name.endsWith(".json"));
}

module.exports = {
  DATA,
  StoreError,
  addVersion,
  comparable,
  createRecord,
  getRecord,
  getVersion,
  hasRecords,
  listRecords,
  listVersions,
  newId,
  readServices,
  readState,
  sameContent,
  saveRecord,
  statusOf,
  trashRecord,
  updateDraft,
  writeServices,
  writeState,
};
