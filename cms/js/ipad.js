/**
 * iPad backend. The editor talks to it instead of the computer. Drafts live
 * on the device and sync to the private GitHub repository when there is a connection.
 */
import { h, btn } from "./dom.js";
import { deleteDoc, docsWithPrefix, getBlob, getDoc, putBlob, putDoc, recordKey, trashKey, uploadKey, versionKey } from "./ipad-db.js";
import {
  CONTENT_OWNER, CONTENT_REPO, commitFiles, dispatchPublish, github, loadTree, readBlob, textOf, websiteAssets,
} from "./ipad-github.js";
import {
  CATEGORIES, LAYOUTS, TYPES, assetSet, checkpoint, create, detail, discard, duplicate, fail,
  publicInsights, publishRecord, remove, restore, saveDraft, statusOf, summary, unpublish, validate, versionContent, versionsOf,
} from "./ipad-model.js";

let active = false;
let world = null;
let syncTimer = null;

export function ipadActive() {
  return active;
}

export function shouldUseIpad() {
  const host = location.hostname;
  if (host === "127.0.0.1" || host === "localhost") {
    return new URLSearchParams(location.search).get("ipad") === "1";
  }
  return true;
}

function isIos() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

export function runningAsApp() {
  return navigator.standalone === true || window.matchMedia("(display-mode: standalone)").matches;
}

export function inSafariOnIos() {
  return isIos() && !runningAsApp();
}

function emptyWorld() {
  return {
    records: {}, versions: {}, trash: {}, services: {}, state: {}, uploads: {},
    dirtyRecords: new Set(), dirtyVersions: new Set(), dirtyTrash: new Set(),
    servicesDirty: false, stateDirty: false, deleted: [],
    sha: {},
    meta: { token: "", owner: CONTENT_OWNER, repo: CONTENT_REPO, ipad: true, assets: [], conflicts: [] },
  };
}

async function loadWorld() {
  world = emptyWorld();
  const meta = await getDoc("meta");
  if (meta) world.meta = Object.assign(world.meta, meta, { ipad: true });
  const deleted = await getDoc("deleted");
  world.deleted = Array.isArray(deleted) ? deleted : [];
  const services = await getDoc("services");
  if (services) {
    world.services = services.json || {};
    world.servicesDirty = Boolean(services.dirty);
    world.sha.services = services.remoteSha || null;
  }
  const state = await getDoc("state");
  if (state) {
    world.state = state.json || {};
    world.stateDirty = Boolean(state.dirty);
    world.sha.state = state.remoteSha || null;
  }
  for (const row of await docsWithPrefix("record:")) {
    world.records[row.value.record.id] = row.value.record;
    if (row.value.dirty) world.dirtyRecords.add(row.value.record.id);
    world.sha[row.key] = row.value.remoteSha || null;
  }
  for (const row of await docsWithPrefix("version:")) {
    const entry = row.value.entry;
    world.versions[entry.insightId + "/" + entry.id] = entry;
    if (row.value.dirty) world.dirtyVersions.add(entry.insightId + "/" + entry.id);
    world.sha[row.key] = row.value.remoteSha || null;
  }
  for (const row of await docsWithPrefix("trash:")) {
    world.trash[row.value.record.id] = row.value.record;
    if (row.value.dirty) world.dirtyTrash.add(row.value.record.id);
    world.sha[row.key] = row.value.remoteSha || null;
  }
  for (const row of await docsWithPrefix("upload:")) {
    world.uploads[row.key.slice("upload:".length)] = { dirty: Boolean(row.value.dirty), remoteSha: row.value.remoteSha || null };
  }
}

async function persist() {
  for (const id of world.dirtyRecords) {
    await putDoc(recordKey(id), { record: world.records[id], dirty: true, remoteSha: world.sha[recordKey(id)] || null });
  }
  for (const key of world.dirtyVersions) {
    const entry = world.versions[key];
    await putDoc(versionKey(entry.insightId, entry.id), { entry, dirty: true, remoteSha: world.sha[versionKey(entry.insightId, entry.id)] || null });
  }
  for (const id of world.dirtyTrash) {
    await putDoc(trashKey(id), { record: world.trash[id], dirty: true, remoteSha: world.sha[trashKey(id)] || null });
  }
  if (world.servicesDirty) await putDoc("services", { json: world.services, dirty: true, remoteSha: world.sha.services || null });
  if (world.stateDirty) await putDoc("state", { json: world.state, dirty: true, remoteSha: world.sha.state || null });
  await putDoc("deleted", world.deleted);
  await putDoc("meta", world.meta);
}

function assets() {
  const set = assetSet(world.meta.assets);
  for (const src of Object.keys(world.uploads)) set.add(src);
  return set;
}

function scheduleSync() {
  if (!world.meta.token || !navigator.onLine) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => { push("Sync insights from the iPad.").catch(() => {}); }, 2000);
}

async function afterChange() {
  await persist();
  scheduleSync();
}

function bytesOf(value) {
  return new TextEncoder().encode(JSON.stringify(value, null, 2) + "\n");
}

function repoOf(kind, id, vid) {
  if (kind === "record") return "data/insights/" + id + ".json";
  if (kind === "version") return "data/versions/" + id + "/" + vid + ".json";
  if (kind === "trash") return "data/trash/" + id + ".json";
  if (kind === "services") return "data/services.json";
  if (kind === "state") return "data/state.json";
  return "data/uploads/" + id.replace(/^assets\/uploads\//, "");
}

async function pull() {
  const token = world.meta.token;
  const remote = await loadTree(token, world.meta.owner, world.meta.repo);
  const conflicts = [];
  let pulled = 0;
  for (const [repoPath, sha] of remote.files) {
    if (!repoPath.startsWith("data/")) continue;
    const applied = await applyRemote(repoPath, sha, conflicts);
    if (applied) pulled += 1;
  }
  if (remote.parent) {
    for (const id of Object.keys(world.records)) {
      const repoPath = repoOf("record", id);
      if (remote.files.has(repoPath) || !world.sha[recordKey(id)]) continue;
      if (world.dirtyRecords.has(id)) conflicts.push(world.records[id].draft.title || id);
      else {
        delete world.records[id];
        delete world.sha[recordKey(id)];
        await deleteDoc(recordKey(id));
        pulled += 1;
      }
    }
  }
  try { world.meta.assets = await websiteAssets(); } catch (err) { /* keep the previous list */ }
  world.meta.conflicts = conflicts;
  await persist();
  return { pulled, conflicts };
}

async function applyRemote(repoPath, sha, conflicts) {
  const token = world.meta.token;
  if (repoPath.startsWith("data/uploads/")) {
    const src = "assets/uploads/" + repoPath.slice("data/uploads/".length);
    const local = world.uploads[src];
    if (local && local.remoteSha === sha) return false;
    if (local && local.dirty && local.remoteSha && local.remoteSha !== sha) {
      conflicts.push(src);
      return false;
    }
    const bytes = await readBlob(token, world.meta.owner, world.meta.repo, sha);
    await putBlob(src, new Blob([bytes]));
    world.uploads[src] = { dirty: false, remoteSha: sha };
    await putDoc(uploadKey(src), world.uploads[src]);
    return true;
  }
  const target = targetOf(repoPath);
  if (!target) return false;
  if (target.remoteSha === sha) return false;
  if (target.dirty && target.remoteSha && target.remoteSha !== sha) {
    conflicts.push(target.label);
    return false;
  }
  const json = JSON.parse(textOf(await readBlob(token, world.meta.owner, world.meta.repo, sha)));
  await target.write(json, sha);
  return true;
}

function targetOf(repoPath) {
  const insight = repoPath.match(/^data\/insights\/(in_[a-f0-9]{10})\.json$/);
  if (insight) {
    const id = insight[1];
    return {
      label: (world.records[id] && world.records[id].draft.title) || id,
      remoteSha: world.sha[recordKey(id)] || null,
      dirty: world.dirtyRecords.has(id),
      write: async (json, sha) => {
        world.records[id] = json;
        world.dirtyRecords.delete(id);
        world.sha[recordKey(id)] = sha;
        await putDoc(recordKey(id), { record: json, dirty: false, remoteSha: sha });
      },
    };
  }
  const version = repoPath.match(/^data\/versions\/(in_[a-f0-9]{10})\/([^/]+)\.json$/);
  if (version) {
    const key = version[1] + "/" + version[2].replace(/\.json$/, "");
    const vid = version[2].replace(/\.json$/, "");
    return {
      label: key,
      remoteSha: world.sha[versionKey(version[1], vid)] || null,
      dirty: world.dirtyVersions.has(key),
      write: async (json, sha) => {
        world.versions[key] = json;
        world.dirtyVersions.delete(key);
        world.sha[versionKey(version[1], vid)] = sha;
        await putDoc(versionKey(version[1], vid), { entry: json, dirty: false, remoteSha: sha });
      },
    };
  }
  const trash = repoPath.match(/^data\/trash\/(in_[a-f0-9]{10})\.json$/);
  if (trash) {
    return {
      label: trash[1],
      remoteSha: world.sha[trashKey(trash[1])] || null,
      dirty: world.dirtyTrash.has(trash[1]),
      write: async (json, sha) => {
        world.trash[trash[1]] = json;
        world.dirtyTrash.delete(trash[1]);
        world.sha[trashKey(trash[1])] = sha;
        await putDoc(trashKey(trash[1]), { record: json, dirty: false, remoteSha: sha });
      },
    };
  }
  if (repoPath === "data/services.json") {
    return {
      label: "services",
      remoteSha: world.sha.services || null,
      dirty: world.servicesDirty,
      write: async (json, sha) => {
        world.services = json;
        world.servicesDirty = false;
        world.sha.services = sha;
        await putDoc("services", { json, dirty: false, remoteSha: sha });
      },
    };
  }
  if (repoPath === "data/state.json") {
    return {
      label: "state",
      remoteSha: world.sha.state || null,
      dirty: world.stateDirty,
      write: async (json, sha) => {
        const pendingSlugs = world.state.pendingSlugs;
        const pendingPublish = world.state.pendingPublish;
        world.state = json;
        if (pendingPublish) {
          world.state.pendingSlugs = pendingSlugs;
          world.state.pendingPublish = true;
          world.stateDirty = true;
        } else world.stateDirty = false;
        world.sha.state = sha;
        await putDoc("state", { json: world.state, dirty: world.stateDirty, remoteSha: sha });
      },
    };
  }
  return null;
}

async function push(message) {
  const files = [];
  const sent = [];
  for (const id of world.dirtyRecords) {
    if (world.meta.conflicts.includes(world.records[id].draft.title || id)) continue;
    files.push({ repoPath: repoOf("record", id), bytes: bytesOf(world.records[id]) });
    sent.push({ kind: "record", id });
  }
  for (const key of world.dirtyVersions) {
    const entry = world.versions[key];
    files.push({ repoPath: repoOf("version", entry.insightId, entry.id), bytes: bytesOf(entry) });
    sent.push({ kind: "version", key });
  }
  for (const id of world.dirtyTrash) {
    files.push({ repoPath: repoOf("trash", id), bytes: bytesOf(world.trash[id]) });
    sent.push({ kind: "trash", id });
  }
  if (world.servicesDirty) {
    files.push({ repoPath: repoOf("services"), bytes: bytesOf(world.services) });
    sent.push({ kind: "services" });
  }
  if (world.stateDirty) {
    files.push({ repoPath: repoOf("state"), bytes: bytesOf(world.state) });
    sent.push({ kind: "state" });
  }
  for (const src of Object.keys(world.uploads)) {
    if (!world.uploads[src].dirty || (world.meta.conflicts || []).includes(src)) continue;
    const blob = await getBlob(src);
    if (!blob) continue;
    files.push({ repoPath: repoOf("upload", src), bytes: new Uint8Array(await blob.arrayBuffer()) });
    sent.push({ kind: "upload", src });
  }
  for (const repoPath of world.deleted) files.push({ repoPath, delete: true });
  if (!files.length) return { pushed: 0 };
  const shas = await commitFiles(world.meta.token, world.meta.owner, world.meta.repo, files, message);
  for (const item of sent) {
    if (item.kind === "record") {
      world.dirtyRecords.delete(item.id);
      world.sha[recordKey(item.id)] = shas[repoOf("record", item.id)];
      await putDoc(recordKey(item.id), { record: world.records[item.id], dirty: false, remoteSha: world.sha[recordKey(item.id)] });
    } else if (item.kind === "version") {
      world.dirtyVersions.delete(item.key);
      const entry = world.versions[item.key];
      world.sha[versionKey(entry.insightId, entry.id)] = shas[repoOf("version", entry.insightId, entry.id)];
      await putDoc(versionKey(entry.insightId, entry.id), { entry, dirty: false, remoteSha: world.sha[versionKey(entry.insightId, entry.id)] });
    } else if (item.kind === "trash") {
      world.dirtyTrash.delete(item.id);
      world.sha[trashKey(item.id)] = shas[repoOf("trash", item.id)];
      await putDoc(trashKey(item.id), { record: world.trash[item.id], dirty: false, remoteSha: world.sha[trashKey(item.id)] });
    } else if (item.kind === "services") {
      world.servicesDirty = false;
      world.sha.services = shas[repoOf("services")];
      await putDoc("services", { json: world.services, dirty: false, remoteSha: world.sha.services });
    } else if (item.kind === "state") {
      world.stateDirty = false;
      world.sha.state = shas[repoOf("state")];
      await putDoc("state", { json: world.state, dirty: false, remoteSha: world.sha.state });
    } else if (item.kind === "upload") {
      world.uploads[item.src] = { dirty: false, remoteSha: shas[repoOf("upload", item.src)] };
      await putDoc(uploadKey(item.src), world.uploads[item.src]);
    }
  }
  world.deleted = [];
  await putDoc("deleted", []);
  return { pushed: sent.length };
}

function meta() {
  const topics = new Set(["Natural Hazards", "Climate Risk", "Infrastructure", "Territorial Exposure", "Geopolitical Risk", "Operational Resilience", "Strategic Recovery", "Governance"]);
  const regions = new Set(["Europe", "Latin America", "North America", "Asia", "Middle East", "Africa"]);
  for (const record of Object.values(world.records)) {
    for (const content of [record.draft, record.published]) {
      if (!content) continue;
      (content.topics || []).forEach((topic) => topics.add(topic));
      (content.regions || []).forEach((region) => regions.add(region));
    }
  }
  return {
    services: world.services, types: TYPES, categories: CATEGORIES, layouts: LAYOUTS,
    topics: Array.from(topics).sort(), regions: Array.from(regions).sort(),
    drift: false, siteOrigin: "https://terranovastrategy.com", ipad: true,
    offline: !navigator.onLine, conflicts: world.meta.conflicts || [],
  };
}

function mediaList() {
  const used = new Map();
  const note = (src, record) => {
    if (!src) return;
    if (!used.has(src)) used.set(src, []);
    used.get(src).push({ id: record.id, title: (record.draft && record.draft.title) || "Untitled" });
  };
  const walk = (value, record) => {
    if (!value || typeof value !== "object") return;
    if (typeof value.src === "string") note(value.src, record);
    for (const child of Object.values(value)) walk(child, record);
  };
  for (const record of Object.values(world.records)) {
    walk(record.draft, record);
    walk(record.published, record);
  }
  const paths = new Set(world.meta.assets || []);
  for (const src of Object.keys(world.uploads)) paths.add(src);
  return Array.from(paths).sort().map((src) => {
    const name = src.split("/").pop();
    const folder = src.slice(0, src.lastIndexOf("/"));
    return {
      image: { src }, src, name, folder, size: 0, modifiedAt: null,
      optimised: /\/opt\/|\.webp$/i.test(src),
      usedBy: used.get(src) || [],
      upload: world.uploads[src] ? { uploadedAt: null, original: src } : null,
    };
  });
}

function decode(data, label) {
  try {
    const binary = atob(data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch (err) {
    fail(400, "The " + label + " could not be read.");
  }
}

function imageType(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "jpg";
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return "png";
  if (bytes[0] === 0x47 && bytes[1] === 0x49) return "gif";
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]) === "WEBP") return "webp";
  return "";
}

async function saveUpload(payload) {
  const original = decode(payload.original, "original image");
  const originalType = imageType(original);
  if (!originalType) fail(415, "Only JPEG, PNG, WebP, AVIF or GIF images can be uploaded.");
  const variants = (payload.variants || []).map((variant) => {
    const width = Number(variant.width);
    if (!Number.isInteger(width) || width < 50 || width > 4000) fail(400, "Invalid image width.");
    const buffer = decode(variant.data, "resized image");
    if (imageType(buffer) !== "webp") fail(415, "Resized copies must be WebP.");
    return { width, buffer };
  });
  if (!variants.length || variants.length > 6) fail(400, "Expected between 1 and 6 resized copies.");
  const social = payload.social ? decode(payload.social, "social image") : null;
  if (social && imageType(social) !== "jpg") fail(415, "The social image must be JPEG.");
  let base = String(payload.name || "image").replace(/\.[^.]+$/, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "image";
  const taken = new Set([...(world.meta.assets || []), ...Object.keys(world.uploads)]);
  if ([...taken].some((src) => src.includes("/" + base + "-") || src.includes("/" + base + "."))) base += "-" + Date.now().toString(36);
  const image = { src: "", variants: [] };
  for (const variant of variants.sort((a, b) => a.width - b.width)) {
    const src = "assets/uploads/" + base + "-" + variant.width + ".webp";
    await putBlob(src, new Blob([variant.buffer], { type: "image/webp" }));
    world.uploads[src] = { dirty: true, remoteSha: null };
    await putDoc(uploadKey(src), world.uploads[src]);
    image.variants.push({ src, width: variant.width });
  }
  const main = variants.filter((variant) => variant.width <= 1600).pop() || variants[0];
  image.src = "assets/uploads/" + base + "-" + main.width + ".webp";
  const originalSrc = "assets/uploads/originals/" + base + "." + originalType;
  const originalMime = { jpg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp" }[originalType] || "application/octet-stream";
  await putBlob(originalSrc, new Blob([original], { type: originalMime }));
  world.uploads[originalSrc] = { dirty: true, remoteSha: null };
  await putDoc(uploadKey(originalSrc), world.uploads[originalSrc]);
  if (social) {
    image.social = "assets/uploads/" + base + "-social.jpg";
    await putBlob(image.social, new Blob([social], { type: "image/jpeg" }));
    world.uploads[image.social] = { dirty: true, remoteSha: null };
    await putDoc(uploadKey(image.social), world.uploads[image.social]);
  }
  scheduleSync();
  return image;
}

export async function ipadRequest(method, url) {
  const body = arguments[2];
  const parts = url.split("?")[0].split("/").filter(Boolean);
  const id = parts[1];
  const action = parts[2];
  const vid = parts[3];
  try {
    if (method === "GET" && parts[0] === "session") {
      return { authenticated: Boolean(world.meta.token), setupRequired: !world.meta.token, ipad: true };
    }
    if (!world.meta.token) fail(401, "Connect the iPad to GitHub first.");
    if (method === "GET" && parts[0] === "meta") return meta();
    if (method === "GET" && parts.length === 1 && parts[0] === "insights") {
      return { insights: Object.values(world.records).sort((a, b) => a.order - b.order).map(summary) };
    }
    if (method === "POST" && parts.length === 1 && parts[0] === "insights") {
      const result = create(world);
      await afterChange();
      return result;
    }
    if (parts[0] === "insights" && id) {
      if (method === "GET" && parts.length === 2) return detail(world.records[id] || fail(404, "Insight not found"));
      if (method === "PUT" && parts.length === 2) {
        const result = saveDraft(world, id, body.draft, body.revision);
        world.meta.conflicts = (world.meta.conflicts || []).filter((name) => name !== (result.record.draft.title || id));
        await afterChange();
        return result;
      }
      if (method === "DELETE" && parts.length === 2) {
        if (world.sha[recordKey(id)]) world.deleted.push("data/insights/" + id + ".json");
        const result = remove(world, id);
        world.dirtyRecords.delete(id);
        await deleteDoc(recordKey(id));
        await afterChange();
        return result;
      }
      if (method === "POST" && action === "duplicate") { const result = duplicate(world, id); await afterChange(); return result; }
      if (method === "POST" && action === "validate") return validate(world.records[id] || fail(404, "Insight not found"), world.records[id].draft, Object.values(world.records), world.services, assets());
      if (method === "POST" && action === "publish") { const result = publishRecord(world, id, body.revision, assets()); await afterChange(); return result; }
      if (method === "POST" && action === "unpublish") { const result = unpublish(world, id); await afterChange(); return result; }
      if (method === "POST" && action === "discard") { const result = discard(world, id, body.revision); await afterChange(); return result; }
      if (method === "GET" && action === "versions" && !vid) return { versions: versionsOf(world, id) };
      if (method === "POST" && action === "versions" && !vid) { const result = checkpoint(world, id, body.note); await afterChange(); return result; }
      if (method === "GET" && action === "versions" && vid) return versionContent(world, id, decodeURIComponent(vid));
      if (method === "POST" && action === "versions" && parts[4] === "restore") {
        const result = restore(world, id, decodeURIComponent(vid));
        await afterChange();
        return result;
      }
    }
    if (method === "GET" && parts[0] === "media") return { media: mediaList() };
    if (method === "POST" && parts[0] === "media") return { image: await saveUpload(body) };
    if (method === "GET" && parts[0] === "deploy") {
      const pending = Boolean(world.state.pendingPublish);
      return {
        branch: "main",
        upstream: world.meta.owner + "/" + world.meta.repo,
        unpushed: [],
        publishable: pending ? [{ path: "Published insights ready for the website", change: "modified" }] : [],
        other: [],
        ipad: true,
      };
    }
    if (method === "POST" && parts[0] === "deploy") {
      const slugs = (world.state.pendingSlugs || []).slice();
      world.state = Object.assign({}, world.state, { pendingSlugs: [], pendingPublish: false });
      world.stateDirty = true;
      await persist();
      try {
        await push(body.message || "Publish insights");
        await dispatchPublish(world.meta.token, world.meta.owner, world.meta.repo, body.message, slugs);
      } catch (err) {
        world.state.pendingSlugs = slugs;
        world.state.pendingPublish = true;
        world.stateDirty = true;
        await persist();
        throw err;
      }
      return { pushed: true, output: ["GitHub is rebuilding the website. Cloudflare will update terranovastrategy.com in a minute or two."] };
    }
    if (method === "POST" && parts[0] === "sync") {
      const pulled = await pull();
      const pushed = await push("Sync insights from the iPad.");
      return { pulled: pulled.pulled, pushed: pushed.pushed, conflicts: world.meta.conflicts || [] };
    }
    fail(404, "Unknown request.");
  } catch (err) {
    if (!err.status) err.status = 500;
    throw err;
  }
}

export async function markIpad(on) {
  const meta = (await getDoc("meta")) || {};
  meta.ipad = Boolean(on);
  await putDoc("meta", meta);
}

export async function ipadDisconnect() {
  world.meta.token = "";
  await putDoc("meta", world.meta);
}

function connectScreen(app) {
  const token = h("input", { class: "input", type: "password", autocomplete: "off", required: true, autofocus: true, placeholder: "github_pat_…" });
  const error = h("p", { class: "auth__error", role: "alert" });
  const submit = h("button", { type: "submit", class: "btn btn--primary btn--block" }, "Connect and download insights");
  const form = h("form", {
    onSubmit: async (event) => {
      event.preventDefault();
      error.textContent = "";
      submit.disabled = true;
      try {
        const value = token.value.trim();
        if (value.length < 20) throw new Error("Paste the GitHub token.");
        await github(value, "GET", "/repos/" + CONTENT_OWNER + "/" + CONTENT_REPO);
        world.meta.token = value;
        world.meta.owner = CONTENT_OWNER;
        world.meta.repo = CONTENT_REPO;
        await putDoc("meta", world.meta);
        await pull();
        active = true;
        location.reload();
      } catch (err) {
        error.textContent = err.status === 404
          ? "That token cannot see the private repository TerraNova-CMS. Create it for that repository only."
          : err.status === 401
          ? "GitHub did not accept that token. Create a new fine-grained token and paste the whole value."
          : err.status === 403
          ? "That token needs Contents and Actions set to read and write on TerraNova-CMS."
          : err.message;
        submit.disabled = false;
      }
    },
  },
  h("div", { class: "field" }, h("label", { class: "field__label" }, "GitHub token"), token),
  submit, error);
  const install = h("div", { class: "install-steps" },
    h("p", null, "Safari is only used to install the app. The app is the icon on your Home Screen. It stores drafts on the iPad and opens with Safari closed, including when you have no connection."),
    h("ol", null,
      h("li", null, "Tap the Share button in Safari."),
      h("li", null, "Tap Add to Home Screen, then Add."),
      h("li", null, "Open the Insights icon and paste the GitHub token there once. You do not stay logged in to Safari or to GitHub.")));
  const inApp = runningAsApp();
  app.replaceChildren(h("div", { class: "auth" }, h("div", { class: "auth__card", style: { maxWidth: "460px" } },
    h("img", { src: "/assets/brand/terranova-logo.webp?v=4", alt: "Terranova Strategy" }),
    h("h1", null, inApp ? "Insights" : "Install Insights"),
    inSafariOnIos() ? install : null,
    inApp ? h("p", null, "Paste the token once. It stays in this app, not in the browser. After the insights download, you can write with no connection and with Safari closed.") : null,
    !inSafariOnIos() ? h("p", null, "On the iPad, open this page in Safari and use Add to Home Screen. Then paste a fine-grained token for ", h("strong", null, CONTENT_OWNER + "/" + CONTENT_REPO), ", with Contents and Actions set to read and write.") : null,
    !inSafariOnIos() ? h("p", null, h("a", { href: "https://github.com/settings/personal-access-tokens/new", target: "_blank", rel: "noopener" }, "Create the token on GitHub")) : null,
    !inSafariOnIos() ? form : null)));
  if (!inSafariOnIos()) token.focus();
}

export async function ipadBoot(app) {
  await loadWorld();
  world.meta.ipad = true;
  await putDoc("meta", world.meta);
  if (!world.meta.token) {
    connectScreen(app);
    return false;
  }
  active = true;
  if (navigator.onLine) {
    try { await pull(); } catch (err) { world.meta.offlineError = err.message; await putDoc("meta", world.meta); }
  }
  return true;
}

export async function registerIpadWorker() {
  if (!("serviceWorker" in navigator)) return;
  try {
    await navigator.serviceWorker.register("/cms/sw.js", { scope: "/", type: "module" });
    await navigator.serviceWorker.ready;
  } catch (err) {
    console.error(err);
  }
}

export { publicInsights };
