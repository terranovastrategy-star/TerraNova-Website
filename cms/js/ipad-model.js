/** Record, validation and preview-catalog logic for the iPad. No network and no storage. */

export const TYPES = ["insight", "case", "perspective", "study"];
export const CATEGORIES = ["natural-hazards", "territorial-risk", "geopolitics", "infrastructure", "resilience", "recovery"];
export const LAYOUTS = ["text", "text-image", "image-text", "full-image", "two-images", "before-after", "quote", "key-thought"];
const RESERVED = new Set(["index", "article", "flood-exposure-beyond-the-hazard-map"]);
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const LINK_TARGET = /^(https?:\/\/[^\s]+|mailto:[^\s]+|\/[^\s]*|insight:in_[a-f0-9]{10})$/;
const INLINE_LINK = /\[([^\]]*)\]\(([^)]*)\)/g;
const ID = /^in_[a-f0-9]{10}$/;
const VERSION = /^[0-9]{8}T[0-9]{9}Z-[a-z]+-[a-f0-9]{4}$/;
const CHECKPOINT = 20 * 60 * 1000;

export function fail(status, message, details) {
  const error = new Error(message);
  error.status = status;
  error.details = details;
  throw error;
}

export function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

export function today() {
  return new Date().toISOString().slice(0, 10);
}

function now() {
  return new Date().toISOString();
}

function randomHex(bytes) {
  const data = new Uint8Array(bytes);
  crypto.getRandomValues(data);
  return Array.from(data, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function newId(world) {
  let id = "in_" + randomHex(5);
  while (world.records[id]) id = "in_" + randomHex(5);
  return id;
}

function versionId(kind) {
  return now().replace(/[-:.]/g, "") + "-" + kind + "-" + randomHex(2);
}

function same(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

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

export function statusOf(record) {
  if (!record.published) return "draft";
  return same(comparable(record.draft), comparable(record.published)) ? "published" : "changed";
}

export function summary(record) {
  const content = record.draft || {};
  const hero = content.heroImage || content.image || {};
  return {
    id: record.id,
    title: content.title || "",
    slug: content.slug || "",
    liveSlug: record.published ? record.published.slug : null,
    status: statusOf(record),
    articleType: content.articleType,
    category: content.category,
    date: content.date,
    excerpt: content.excerpt || content.deck || "",
    hero: hero.src || "",
    featured: Boolean(content.featured),
    pinned: Boolean(content.pinned),
    listingLead: Boolean(content.listingLead),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    publishedAt: record.publishedAt,
    revision: record.revision,
  };
}

export function detail(record) {
  return { record, status: statusOf(record), summary: summary(record) };
}

export function blankContent() {
  const day = today();
  return {
    slug: "", articleType: "insight", category: "territorial-risk", title: "", deck: "", excerpt: "",
    metaTitle: "", metaDescription: "", date: day, updated: day, readingTime: 3,
    author: { name: "Terranova Strategy", role: "Territorial strategy" },
    heroImage: { src: "", alt: "", caption: "" }, countries: [], regions: [], topics: [],
    global: false, globalRelevance: 0.5, editorialRelevance: 0.5, featured: false, intro: "",
    sections: [{ title: "", layout: "text", text: "" }],
    meaning: { title: "", text: "" }, conclusion: { text: "" },
    relatedService: { id: "exposure", note: "" }, contactCta: false, relatedIds: [],
  };
}

function list(world) {
  return Object.values(world.records).sort((a, b) => a.order - b.order);
}

function touch(world, record) {
  world.records[record.id] = record;
  world.dirtyRecords.add(record.id);
}

export function addVersion(world, id, kind, content, note) {
  const entry = { id: versionId(kind), insightId: id, kind, note: note || "", createdAt: now(), content: clone(content) };
  world.versions[id + "/" + entry.id] = entry;
  world.dirtyVersions.add(id + "/" + entry.id);
  return entry;
}

export function create(world) {
  const stamp = now();
  const order = list(world).reduce((max, record) => Math.max(max, record.order), -1) + 1;
  const record = {
    id: newId(world), order, revision: 1, createdAt: stamp, updatedAt: stamp,
    publishedAt: null, published: null, slugHistory: [], draft: blankContent(),
  };
  touch(world, record);
  addVersion(world, record.id, "created", record.draft, "Created");
  return detail(record);
}

function uniqueSlug(world, base, exceptId) {
  const taken = new Set();
  for (const record of list(world)) {
    if (record.id === exceptId) continue;
    if (record.draft.slug) taken.add(record.draft.slug);
    if (record.published) taken.add(record.published.slug);
  }
  if (!base) return "";
  let slug = base;
  let n = 2;
  while (taken.has(slug)) slug = base + "-" + n++;
  return slug;
}

export function duplicate(world, id) {
  const source = world.records[id] || fail(404, "Insight not found");
  const content = clone(source.draft);
  content.title = content.title ? content.title + " (copy)" : "";
  content.slug = uniqueSlug(world, content.slug ? content.slug + "-copy" : "");
  delete content.pinned;
  delete content.listingLead;
  content.relatedIds = (content.relatedIds || []).filter((rid) => rid !== id);
  const stamp = now();
  const order = list(world).reduce((max, record) => Math.max(max, record.order), -1) + 1;
  const record = {
    id: newId(world), order, revision: 1, createdAt: stamp, updatedAt: stamp,
    publishedAt: null, published: null, slugHistory: [], draft: content,
  };
  touch(world, record);
  addVersion(world, record.id, "created", content, "Duplicated from “" + (source.draft.title || "Untitled") + "”");
  return detail(record);
}

export function saveDraft(world, id, draft, revision) {
  const record = world.records[id] || fail(404, "Insight not found");
  if (!draft || typeof draft !== "object" || Array.isArray(draft)) fail(400, "Invalid draft.");
  if (Number(revision) !== record.revision) {
    fail(409, "This insight was changed elsewhere. Reload to get the latest draft.", { revision: record.revision });
  }
  if (same(record.draft, draft)) return detail(record);
  record.draft = draft;
  record.revision += 1;
  record.updatedAt = now();
  touch(world, record);
  const latest = versionsOf(world, id)[0];
  const age = latest ? Date.now() - Date.parse(latest.createdAt) : Infinity;
  if (age > CHECKPOINT && !(latest && same(latest.content, record.draft))) {
    addVersion(world, id, "autosave", record.draft, "Automatic checkpoint");
  }
  return detail(record);
}

export function versionsOf(world, id) {
  return Object.values(world.versions)
    .filter((entry) => entry.insightId === id)
    .map(({ content, ...meta }) => Object.assign(meta, { title: content && content.title }))
    .sort((a, b) => (a.id < b.id ? 1 : -1));
}

export function versionContent(world, id, vid) {
  if (!VERSION.test(String(vid))) fail(400, "Invalid version id");
  const entry = world.versions[id + "/" + vid];
  if (!entry) fail(404, "Version not found");
  return entry;
}

export function checkpoint(world, id, note) {
  const record = world.records[id] || fail(404, "Insight not found");
  addVersion(world, id, "manual", record.draft, String(note || "").slice(0, 200) || "Saved version");
  return detail(record);
}

export function restore(world, id, vid) {
  const record = world.records[id] || fail(404, "Insight not found");
  const version = versionContent(world, id, vid);
  addVersion(world, id, "restore", record.draft, "Draft before restoring an earlier version");
  record.draft = clone(version.content);
  record.revision += 1;
  record.updatedAt = now();
  touch(world, record);
  return detail(record);
}

function addRedirect(world, from, to) {
  if (!from || from === to) return;
  const redirects = Object.assign({}, world.state.redirects || {});
  redirects[from] = to || "";
  world.state = Object.assign({}, world.state, { redirects });
  world.stateDirty = true;
}

function queueSite(world, slug) {
  const pending = new Set(world.state.pendingSlugs || []);
  if (slug) pending.add(slug);
  world.state = Object.assign({}, world.state, { pendingSlugs: Array.from(pending), pendingPublish: true });
  world.stateDirty = true;
}

export function publishRecord(world, id, revision, assets) {
  const record = world.records[id] || fail(404, "Insight not found");
  if (Number(revision) !== record.revision) {
    fail(409, "This insight was changed elsewhere. Reload before publishing.", { revision: record.revision });
  }
  const result = validate(record, record.draft, list(world), world.services, assets);
  if (!result.ok) fail(422, "Fix the highlighted problems before publishing.", result);
  const content = clone(record.draft);
  const previous = record.published;
  const edited = previous && !same(comparable(without(previous)), comparable(without(content)));
  if (edited && content.updated === previous.updated) content.updated = today();
  if (!content.updated || content.updated < content.date) content.updated = content.date;
  if (previous && previous.slug !== content.slug) {
    addRedirect(world, previous.slug, content.slug);
    record.slugHistory = Array.from(new Set((record.slugHistory || []).concat(previous.slug)));
  }
  record.published = content;
  record.draft = clone(content);
  record.publishedAt = now();
  record.revision += 1;
  touch(world, record);
  addVersion(world, id, "publish", content, previous ? "Published changes" : "First published");
  queueSite(world, content.slug);
  return Object.assign(detail(record), { warnings: result.warnings });
}

function without(content) {
  const copy = Object.assign({}, content);
  delete copy.updated;
  return copy;
}

export function unpublish(world, id) {
  const record = world.records[id] || fail(404, "Insight not found");
  if (!record.published) fail(400, "This insight is not published.");
  const slug = record.published.slug;
  addVersion(world, id, "unpublish", record.published, "Unpublished");
  addRedirect(world, slug, "");
  record.slugHistory = Array.from(new Set((record.slugHistory || []).concat(slug)));
  record.published = null;
  record.publishedAt = null;
  record.revision += 1;
  touch(world, record);
  queueSite(world, slug);
  return detail(record);
}

export function discard(world, id, revision) {
  const record = world.records[id] || fail(404, "Insight not found");
  if (!record.published) fail(400, "There is no published version to go back to.");
  if (Number(revision) !== record.revision) fail(409, "This insight was changed elsewhere. Reload before discarding.", { revision: record.revision });
  addVersion(world, id, "discarded", record.draft, "Draft before discarding changes");
  record.draft = clone(record.published);
  record.revision += 1;
  record.updatedAt = now();
  touch(world, record);
  return detail(record);
}

export function remove(world, id) {
  const record = world.records[id] || fail(404, "Insight not found");
  if (record.published) unpublish(world, id);
  const current = world.records[id];
  current.trashedAt = now();
  world.trash[id] = current;
  world.dirtyTrash.add(id);
  delete world.records[id];
  return { id };
}

export function validate(record, content, records, services, assets) {
  const known = assets || new Set();
  const errors = [];
  const warnings = [];
  const error = (field, message) => errors.push({ field, message });
  const warn = (field, message) => warnings.push({ field, message });
  const others = records.filter((item) => item.id !== record.id);
  const byId = new Map(records.map((item) => [item.id, item]));
  const titleOf = (item) => (item.published || item.draft).title || "Untitled";
  const exists = (src) => {
    if (!src || /^https?:/i.test(src)) return true;
    const rel = String(src).replace(/^\/+/, "").split(/[?#]/)[0];
    try { return known.has(decodeURIComponent(rel)); } catch (err) { return known.has(rel); }
  };

  if (!String(content.title || "").trim()) error("title", "Add a title.");
  const slug = String(content.slug || "");
  if (!slug) error("slug", "Add a URL slug.");
  else if (!SLUG.test(slug)) error("slug", "Use lowercase letters, numbers and single hyphens only.");
  else if (slug.length > 90) error("slug", "Keep the URL slug under 90 characters.");
  else if (RESERVED.has(slug) || slug.startsWith("__")) error("slug", "This URL is reserved by the site.");
  else {
    const clash = others.find((item) => (item.published && item.published.slug === slug) || item.draft.slug === slug);
    if (clash) error("slug", "“" + titleOf(clash) + "” already uses this URL.");
    const history = others.find((item) => (item.slugHistory || []).includes(slug));
    if (history) warn("slug", "This URL used to belong to “" + titleOf(history) + "”. Publishing will point it here instead.");
  }
  if (record.published && record.published.slug && slug && record.published.slug !== slug) {
    warn("slug", "The URL changes from /insights/" + record.published.slug + ". The old URL will redirect here.");
  }
  if (!TYPES.includes(content.articleType)) error("articleType", "Choose an article type.");
  if (!CATEGORIES.includes(content.category)) error("category", "Choose a category.");
  if (!validDate(content.date)) error("date", "Set a valid publication date.");
  if (content.updated && !validDate(content.updated)) error("updated", "The updated date is not valid.");
  const minutes = Number(content.readingTime);
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 60) error("readingTime", "Reading time must be 1–60 minutes.");
  checkImage(content.heroImage, "heroImage", true);
  if (!String(content.deck || "").trim()) warn("deck", "A deck (subtitle) helps listings and social previews.");
  if (!String(content.excerpt || "").trim() && !String(content.deck || "").trim()) error("excerpt", "Add an excerpt or a deck: the listing card needs one.");
  if (!paragraphs(content.intro).some((p) => String(p).trim())) warn("intro", "The introduction is empty.");
  const branded = (content.title || "") + " — Terranova Strategy";
  const documentTitle = content.metaTitle || (branded.length <= 60 ? branded : content.title || "");
  if (documentTitle.length > 60) warn("metaTitle", "The browser title is over 60 characters; add a shorter SEO title.");
  const description = content.metaDescription || content.excerpt || content.deck || "";
  if (description.length > 160) warn("metaDescription", "The search description is over 160 characters; add a shorter SEO description.");
  const sections = Array.isArray(content.sections) ? content.sections : [];
  if (!sections.length) warn("sections", "The article body has no blocks.");
  sections.forEach((section, index) => {
    const at = "sections." + index;
    if (!LAYOUTS.includes(section.layout || "text")) error(at, "Unknown block type.");
    if (section.layout === "key-thought" || section.layout === "quote") {
      if (!String(section.quote || "").trim()) error(at + ".quote", "This key thought is empty.");
      return;
    }
    const hasText = paragraphs(section.text).some((p) => String(p).trim());
    if (!hasText && !section.title && !(section.image && section.image.src)) warn(at, "This block is empty and will be skipped.");
    if (section.layout === "two-images" || section.layout === "before-after") {
      checkImage(section.image, at + ".image", true);
      checkImage(section.imageSecondary, at + ".imageSecondary", true);
    } else checkImage(section.image, at + ".image", section.layout === "full-image");
    if (section.link && (section.link.href || section.link.label)) checkTarget(section.link.href, at + ".link", "read-more link");
  });
  walkText(content, "", (text, field) => {
    let match;
    INLINE_LINK.lastIndex = 0;
    while ((match = INLINE_LINK.exec(text))) {
      if (!match[1].trim()) error(field, "A link has no text.");
      checkTarget(match[2], field, "link “" + match[1] + "”");
    }
  });
  const related = Array.isArray(content.relatedIds) ? content.relatedIds : [];
  related.forEach((rid, index) => {
    const target = byId.get(rid);
    if (rid === record.id) error("relatedIds", "An insight cannot be related to itself.");
    else if (!target) warn("relatedIds", "Related insight #" + (index + 1) + " no longer exists and will be ignored.");
    else if (!target.published) warn("relatedIds", "“" + titleOf(target) + "” is not published yet, so it will not appear.");
  });
  if (related.length > 3) warn("relatedIds", "Only the first 3 related insights are shown on the page.");
  if (content.relatedService && content.relatedService.id && !services[content.relatedService.id]) error("relatedService", "Unknown related service.");
  (content.countries || []).forEach((code) => {
    if (!/^[A-Z]{2}$/.test(code)) error("countries", "Country codes must be two capital letters (e.g. CH).");
  });
  for (const name of ["editorialRelevance", "globalRelevance"]) {
    if (content[name] !== undefined && content[name] !== "" && !(Number(content[name]) >= 0 && Number(content[name]) <= 1)) error(name, "Relevance must be between 0 and 1.");
  }
  if (content.listingLead) {
    const lead = others.find((item) => item.published && item.published.listingLead);
    if (lead) warn("listingLead", "“" + titleOf(lead) + "” is also set as the listing lead; the first one in the catalog wins.");
  }
  return { errors, warnings, ok: errors.length === 0 };

  function validDate(value) {
    if (!DATE.test(String(value || ""))) return false;
    const time = Date.parse(value + "T00:00:00Z");
    return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value;
  }
  function paragraphs(value) {
    if (!value) return [];
    return Array.isArray(value) ? value : [value];
  }
  function checkImage(image, field, required) {
    if (!image || !image.src) { if (required) error(field, "Choose an image."); return; }
    if (!exists(image.src)) error(field, "The image file is missing: " + image.src);
    if (!String(image.alt || "").trim()) error(field + ".alt", "Describe the image (alt text) for accessibility.");
    for (const variant of image.variants || []) if (!exists(variant.src)) error(field, "A resized copy is missing: " + variant.src);
  }
  function checkTarget(href, field, label) {
    const target = String(href || "").trim();
    if (!target) return error(field, "The " + label + " has no address.");
    const relative = /^[A-Za-z0-9][A-Za-z0-9._/-]*(#[\w-]+)?$/.test(target);
    if (!LINK_TARGET.test(target) && !relative) return error(field, "The " + label + " has an invalid address: " + target);
    const internal = target.match(/^insight:(in_[a-f0-9]{10})$/);
    if (internal) {
      const linked = byId.get(internal[1]);
      if (!linked) error(field, "The " + label + " points to an insight that no longer exists.");
      else if (!linked.published && linked.id !== record.id) error(field, "The " + label + " points to “" + titleOf(linked) + "”, which is not published.");
    }
  }
}

function walkText(value, field, visit) {
  if (typeof value === "string") return visit(value, field);
  if (Array.isArray(value)) return value.forEach((item, i) => walkText(item, field ? field + "." + i : String(i), visit));
  if (value && typeof value === "object") {
    for (const key of Object.keys(value)) {
      if (key === "src" || key === "href" || key === "slug") continue;
      walkText(value[key], field ? field + "." + key : key, visit);
    }
  }
}

const INLINE_INSIGHT = /\[([^\]]+)\]\(insight:(in_[a-f0-9]{10})\)/g;
const HREF_INSIGHT = /^insight:(in_[a-f0-9]{10})$/;
const FALSE_IS_EMPTY = new Set(["pinned", "listingLead", "contactCta"]);

function resolveLinks(value, idToSlug) {
  if (typeof value === "string") {
    const href = value.match(HREF_INSIGHT);
    if (href) return idToSlug[href[1]] ? "/insights/" + idToSlug[href[1]] : "";
    return value.replace(INLINE_INSIGHT, (all, label, id) => idToSlug[id] ? "[" + label + "](/insights/" + idToSlug[id] + ")" : label);
  }
  if (Array.isArray(value)) return value.map((item) => resolveLinks(item, idToSlug));
  if (value && typeof value === "object") {
    const out = {};
    for (const name of Object.keys(value)) out[name] = resolveLinks(value[name], idToSlug);
    return out;
  }
  return value;
}

function prune(value, name) {
  if (Array.isArray(value)) {
    const items = value.map((item) => prune(item)).filter((item) => item !== undefined);
    return name === "text" ? items.filter((item) => item !== "") : items;
  }
  if (value && typeof value === "object") {
    if (name === "focal" && Number(value.x) === 50 && Number(value.y) === 50) return undefined;
    const out = {};
    for (const key of Object.keys(value)) {
      const next = prune(value[key], key);
      if (next !== undefined) out[key] = next;
    }
    if ("src" in value && !out.src) return undefined;
    if (name === "link" && !out.href) return undefined;
    return Object.keys(out).length ? out : undefined;
  }
  if (value === "" || value === null || value === undefined) return undefined;
  if (value === false && FALSE_IS_EMPTY.has(name)) return undefined;
  if (name === "fit" && value === "cover") return undefined;
  return value;
}

export function publicInsights(records, override) {
  const entries = records
    .filter((record) => record.published || (override && record.id === override.id))
    .sort((a, b) => a.order - b.order)
    .map((record) => ({ id: record.id, content: override && record.id === override.id ? override.content : record.published }));
  const idToSlug = {};
  for (const entry of entries) idToSlug[entry.id] = entry.content.slug;
  return entries.map((entry) => {
    const article = resolveLinks(clone(entry.content), idToSlug);
    const ids = article.relatedIds || [];
    delete article.relatedIds;
    const slugs = ids.filter((rid) => rid !== entry.id).map((rid) => idToSlug[rid]).filter(Boolean);
    const pruned = prune(article) || {};
    if (slugs.length) pruned.relatedArticles = slugs;
    return pruned;
  });
}

export function assetSet(paths) {
  return new Set(paths || []);
}

export { ID };
