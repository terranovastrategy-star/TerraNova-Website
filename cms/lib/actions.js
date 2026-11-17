/**
 * Editorial workflow on top of the store: drafts, publishing, history.
 * Published content only changes through publish(), unpublish() and remove().
 */
const store = require("./store");
const publish = require("./publish");
const { validate } = require("./validate");

const CHECKPOINT_INTERVAL = 20 * 60 * 1000;
const { StoreError } = store;

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function blankContent() {
  const today = publish.today();
  return {
    slug: "",
    articleType: "insight",
    category: "territorial-risk",
    title: "",
    deck: "",
    excerpt: "",
    metaTitle: "",
    metaDescription: "",
    date: today,
    updated: today,
    readingTime: 3,
    author: { name: "Terranova Strategy", role: "Territorial strategy" },
    heroImage: { src: "", alt: "", caption: "" },
    countries: [],
    regions: [],
    topics: [],
    global: false,
    globalRelevance: 0.5,
    editorialRelevance: 0.5,
    featured: false,
    intro: "",
    sections: [{ title: "", layout: "text", text: "" }],
    meaning: { title: "", text: "" },
    conclusion: { text: "" },
    relatedService: { id: "exposure", note: "" },
    contactCta: false,
    relatedIds: [],
  };
}

function summary(record) {
  const content = record.draft || {};
  const hero = content.heroImage || content.image || {};
  return {
    id: record.id,
    title: content.title || "",
    slug: content.slug || "",
    liveSlug: record.published ? record.published.slug : null,
    status: store.statusOf(record),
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

function detail(record) {
  return { record, status: store.statusOf(record), summary: summary(record) };
}

function uniqueSlug(base, exceptId) {
  const records = store.listRecords().filter((record) => record.id !== exceptId);
  const taken = new Set();
  for (const record of records) {
    if (record.draft.slug) taken.add(record.draft.slug);
    if (record.published) taken.add(record.published.slug);
  }
  if (!base) return "";
  let slug = base;
  let n = 2;
  while (taken.has(slug)) slug = base + "-" + n++;
  return slug;
}

function create() {
  return detail(store.createRecord(blankContent()));
}

function duplicate(id) {
  const source = store.getRecord(id);
  const content = clone(source.draft);
  content.title = content.title ? content.title + " (copy)" : "";
  content.slug = uniqueSlug(content.slug ? content.slug + "-copy" : "");
  delete content.pinned;
  delete content.listingLead;
  content.relatedIds = (content.relatedIds || []).filter((rid) => rid !== id);
  const record = store.createRecord(content);
  store.addVersion(record.id, "created", content, "Duplicated from “" + (source.draft.title || "Untitled") + "”");
  return detail(record);
}

/** Autosave. Every 20 minutes of editing also leaves a recoverable checkpoint. */
function saveDraft(id, draft, revision) {
  if (!draft || typeof draft !== "object" || Array.isArray(draft)) throw new StoreError(400, "Invalid draft.");
  const record = store.updateDraft(id, draft, revision);
  const latest = store.listVersions(id)[0];
  const age = latest ? Date.now() - Date.parse(latest.createdAt) : Infinity;
  if (age > CHECKPOINT_INTERVAL) {
    const previous = latest ? store.getVersion(id, latest.id).content : null;
    if (!store.sameContent(previous, record.draft)) store.addVersion(id, "autosave", record.draft, "Automatic checkpoint");
  }
  return detail(record);
}

function checkpoint(id, note) {
  const record = store.getRecord(id);
  store.addVersion(id, "manual", record.draft, String(note || "").slice(0, 200) || "Saved version");
  return detail(record);
}

function check(id) {
  const record = store.getRecord(id);
  return validate(record, record.draft, store.listRecords(), store.readServices());
}

function withoutUpdated(content) {
  const copy = Object.assign({}, content);
  delete copy.updated;
  return copy;
}

function publishInsight(id, revision) {
  const record = store.getRecord(id);
  if (Number(revision) !== record.revision) {
    throw new StoreError(409, "This insight was changed elsewhere. Reload before publishing.", { revision: record.revision });
  }
  const result = validate(record, record.draft, store.listRecords(), store.readServices());
  if (!result.ok) throw new StoreError(422, "Fix the highlighted problems before publishing.", result);

  const content = clone(record.draft);
  const today = publish.today();
  const previous = record.published;
  const edited = previous && !store.sameContent(store.comparable(withoutUpdated(previous)), store.comparable(withoutUpdated(content)));
  if (edited && content.updated === previous.updated) {
    content.updated = today;
  }
  if (!content.updated || content.updated < content.date) content.updated = content.date;

  if (previous && previous.slug !== content.slug) {
    publish.addRedirect(previous.slug, content.slug);
    record.slugHistory = Array.from(new Set((record.slugHistory || []).concat(previous.slug)));
  }
  record.published = content;
  record.draft = clone(content);
  record.publishedAt = new Date().toISOString();
  record.revision += 1;
  store.saveRecord(record);
  store.addVersion(id, "publish", content, previous ? "Published changes" : "First published");
  return Object.assign(detail(record), { site: rebuild([content.slug]), warnings: result.warnings });
}

function unpublish(id) {
  const record = store.getRecord(id);
  if (!record.published) throw new StoreError(400, "This insight is not published.");
  const slug = record.published.slug;
  store.addVersion(id, "unpublish", record.published, "Unpublished");
  publish.addRedirect(slug, "");
  record.slugHistory = Array.from(new Set((record.slugHistory || []).concat(slug)));
  record.published = null;
  record.publishedAt = null;
  record.revision += 1;
  store.saveRecord(record);
  return Object.assign(detail(record), { site: rebuild([]) });
}

function discard(id, revision) {
  const record = store.getRecord(id);
  if (!record.published) throw new StoreError(400, "There is no published version to go back to.");
  store.addVersion(id, "discarded", record.draft, "Draft before discarding changes");
  return detail(store.updateDraft(id, clone(record.published), revision));
}

/** Deleting a published insight unpublishes it first (its URL then points to the listing). */
function remove(id) {
  const record = store.getRecord(id);
  let site = null;
  if (record.published) site = unpublish(id).site;
  store.trashRecord(id);
  return { id, site };
}

function restore(id, versionId) {
  const record = store.getRecord(id);
  const version = store.getVersion(id, versionId);
  store.addVersion(id, "restore", record.draft, "Draft before restoring an earlier version");
  return detail(store.updateDraft(id, clone(version.content), record.revision));
}

function rebuild(touched) {
  const result = publish.publishSite({ touched: touched || [] });
  return { created: result.created, removed: result.removed, dataVersion: result.dataVersion };
}

module.exports = {
  blankContent,
  check,
  checkpoint,
  create,
  detail,
  discard,
  duplicate,
  publishInsight,
  rebuild,
  remove,
  restore,
  saveDraft,
  summary,
  unpublish,
};
