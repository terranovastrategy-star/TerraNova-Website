/**
 * Pre-publish checks. Errors block publishing; warnings are advisory.
 * Each issue carries a field path (e.g. "sections.2.image.alt") for the editor.
 */
const fs = require("fs");
const path = require("path");
const { ROOT } = require("./catalog");

const TYPES = ["insight", "case", "perspective", "study"];
const CATEGORIES = ["natural-hazards", "territorial-risk", "geopolitics", "infrastructure", "resilience", "recovery"];
const LAYOUTS = ["text", "text-image", "image-text", "full-image", "two-images", "before-after", "quote", "key-thought"];
const RESERVED_SLUGS = new Set(["index", "article", "flood-exposure-beyond-the-hazard-map"]);
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const LINK_TARGET = /^(https?:\/\/[^\s]+|mailto:[^\s]+|\/[^\s]*|insight:in_[a-f0-9]{10})$/;
const INLINE_LINK = /\[([^\]]*)\]\(([^)]*)\)/g;

function assetExists(src) {
  if (!src || /^https?:/i.test(src)) return true;
  let rel;
  try {
    rel = decodeURIComponent(String(src).replace(/^\/+/, "").split(/[?#]/)[0]);
  } catch (err) {
    return false;
  }
  const full = path.resolve(ROOT, rel);
  return full.startsWith(ROOT + path.sep) && fs.existsSync(full);
}

function validDate(value) {
  if (!DATE.test(String(value || ""))) return false;
  const time = Date.parse(value + "T00:00:00Z");
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value;
}

function paragraphs(value) {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

function documentTitle(content) {
  if (content.metaTitle) return content.metaTitle;
  const branded = (content.title || "") + " — Terranova Strategy";
  return branded.length <= 60 ? branded : content.title || "";
}

function validate(record, content, records, services) {
  const errors = [];
  const warnings = [];
  const error = (field, message) => errors.push({ field, message });
  const warn = (field, message) => warnings.push({ field, message });
  const others = records.filter((item) => item.id !== record.id);
  const byId = new Map(records.map((item) => [item.id, item]));
  const titleOf = (item) => (item.published || item.draft).title || "Untitled";

  if (!String(content.title || "").trim()) error("title", "Add a title.");

  const slug = String(content.slug || "");
  if (!slug) error("slug", "Add a URL slug.");
  else if (!SLUG.test(slug)) error("slug", "Use lowercase letters, numbers and single hyphens only.");
  else if (slug.length > 90) error("slug", "Keep the URL slug under 90 characters.");
  else if (RESERVED_SLUGS.has(slug) || slug.startsWith("__")) error("slug", "This URL is reserved by the site.");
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
  if (!String(content.excerpt || "").trim() && !String(content.deck || "").trim()) {
    error("excerpt", "Add an excerpt or a deck: the listing card needs one.");
  }
  if (!paragraphs(content.intro).some((p) => String(p).trim())) warn("intro", "The introduction is empty.");
  if (documentTitle(content).length > 60) warn("metaTitle", "The browser title is over 60 characters; add a shorter SEO title.");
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
    } else {
      checkImage(section.image, at + ".image", section.layout === "full-image");
    }
    if (section.link && (section.link.href || section.link.label)) {
      checkTarget(section.link.href, at + ".link", "read-more link");
    }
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
  related.forEach((id, index) => {
    const target = byId.get(id);
    if (id === record.id) error("relatedIds", "An insight cannot be related to itself.");
    else if (!target) warn("relatedIds", "Related insight #" + (index + 1) + " no longer exists and will be ignored.");
    else if (!target.published) warn("relatedIds", "“" + titleOf(target) + "” is not published yet, so it will not appear.");
  });
  if (related.length > 3) warn("relatedIds", "Only the first 3 related insights are shown on the page.");

  if (content.relatedService && content.relatedService.id && !services[content.relatedService.id]) {
    error("relatedService", "Unknown related service.");
  }
  (content.countries || []).forEach((code) => {
    if (!/^[A-Z]{2}$/.test(code)) error("countries", "Country codes must be two capital letters (e.g. CH).");
  });
  for (const name of ["editorialRelevance", "globalRelevance"]) {
    if (content[name] !== undefined && content[name] !== "" && !(Number(content[name]) >= 0 && Number(content[name]) <= 1)) {
      error(name, "Relevance must be between 0 and 1.");
    }
  }
  if (content.listingLead) {
    const lead = others.find((item) => item.published && item.published.listingLead);
    if (lead) warn("listingLead", "“" + titleOf(lead) + "” is also set as the listing lead; the first one in the catalog wins.");
  }

  return { errors, warnings, ok: errors.length === 0 };

  function checkImage(image, field, required) {
    if (!image || !image.src) {
      if (required) error(field, "Choose an image.");
      return;
    }
    if (!assetExists(image.src)) error(field, "The image file is missing: " + image.src);
    if (!String(image.alt || "").trim()) error(field + ".alt", "Describe the image (alt text) for accessibility.");
    for (const variant of image.variants || []) {
      if (!assetExists(variant.src)) error(field, "A resized copy is missing: " + variant.src);
    }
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
      else if (!linked.published && linked.id !== record.id) {
        error(field, "The " + label + " points to “" + titleOf(linked) + "”, which is not published.");
      }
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

module.exports = { CATEGORIES, LAYOUTS, TYPES, validate, assetExists };
