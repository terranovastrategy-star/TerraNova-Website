/**
 * Image library and uploads.
 *
 * Uploads keep the original file in assets/uploads/originals/ and store
 * browser-generated WebP copies (several widths) plus a JPEG for social
 * cards in assets/uploads/. File types are checked by content, not name.
 */
const fs = require("fs");
const path = require("path");
const { ROOT } = require("./catalog");
const { StoreError } = require("./store");

const LIBRARY_DIRS = ["assets/images", "assets/graphics", "assets/uploads"];
const SKIP_DIRS = new Set(["originals", "Projects", "placeholders", "__pycache__"]);
const IMAGE_EXT = /\.(webp|jpe?g|png|avif|gif)$/i;
const UPLOADS = path.join(ROOT, "assets", "uploads");
const MAX_ORIGINAL = 25 * 1024 * 1024;
const MAX_VARIANT = 12 * 1024 * 1024;

function encodePath(rel) {
  return rel.split("/").map(encodeURIComponent).join("/");
}

function decodeSrc(src) {
  try {
    return decodeURIComponent(String(src || "")).replace(/^\/+/, "");
  } catch (err) {
    return String(src || "");
  }
}

function walk(dir, rel, out) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    const relPath = rel + "/" + entry.name;
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name) && !entry.name.endsWith("_files")) walk(full, relPath, out);
    } else if (IMAGE_EXT.test(entry.name)) {
      const stat = fs.statSync(full);
      out.push({ path: relPath, size: stat.size, modifiedAt: stat.mtime.toISOString() });
    }
  }
  return out;
}

function imagesOf(content) {
  const list = [];
  if (!content) return list;
  if (content.heroImage && content.heroImage.src) list.push(content.heroImage);
  for (const section of content.sections || []) {
    if (section.image && section.image.src) list.push(section.image);
    if (section.imageSecondary && section.imageSecondary.src) list.push(section.imageSecondary);
  }
  return list;
}

/** Every library image with the insights that use it (draft or published). */
function listMedia(records) {
  const usage = {};
  for (const record of records) {
    const title = (record.draft && record.draft.title) || (record.published && record.published.title) || "Untitled";
    const seen = new Set();
    for (const image of imagesOf(record.draft).concat(imagesOf(record.published))) {
      for (const src of [image.src].concat((image.variants || []).map((v) => v.src))) {
        const key = decodeSrc(src);
        if (seen.has(key)) continue;
        seen.add(key);
        (usage[key] = usage[key] || []).push({ id: record.id, title });
      }
    }
  }
  const files = [];
  for (const dir of LIBRARY_DIRS) walk(path.join(ROOT, dir), dir, files);

  const uploads = {};
  const items = [];
  for (const file of files) {
    const variant = file.path.match(/^assets\/uploads\/(.+)-(\d+)\.webp$/);
    if (variant) {
      const group = (uploads[variant[1]] = uploads[variant[1]] || { base: variant[1], variants: [], file });
      group.variants.push({ src: file.path, width: Number(variant[2]) });
      continue;
    }
    if (/^assets\/uploads\/.+-social\.jpg$/.test(file.path)) continue;
    items.push(entry(file, { src: encodePath(file.path) }));
  }
  for (const group of Object.values(uploads)) {
    group.variants.sort((a, b) => a.width - b.width);
    const main = group.variants.filter((v) => v.width <= 1600).pop() || group.variants[0];
    const image = { src: main.src, variants: group.variants };
    const social = "assets/uploads/" + group.base + "-social.jpg";
    if (fs.existsSync(path.join(ROOT, social))) image.social = social;
    items.push(entry(Object.assign({}, group.file, { path: main.src }), image, readUploadMeta(group.base)));
  }
  return items.sort((a, b) => (a.modifiedAt < b.modifiedAt ? 1 : -1));

  function entry(file, image, upload) {
    return {
      image,
      src: image.src,
      name: upload && upload.originalName ? upload.originalName : path.basename(file.path),
      folder: path.dirname(file.path),
      size: file.size,
      modifiedAt: file.modifiedAt,
      optimised: /\/opt\//.test(file.path) || file.path.startsWith("assets/uploads/"),
      usedBy: usage[file.path] || [],
      upload: upload || null,
    };
  }
}

function readUploadMeta(base) {
  try {
    return JSON.parse(fs.readFileSync(path.join(UPLOADS, "originals", base + ".json"), "utf8"));
  } catch (err) {
    return null;
  }
}

function sniff(buffer) {
  if (buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "jpg";
  if (buffer.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") return "webp";
  if (buffer.toString("ascii", 4, 8) === "ftyp" && /^avi[fs]$/.test(buffer.toString("ascii", 8, 12))) return "avif";
  if (/^GIF8[79]a$/.test(buffer.toString("ascii", 0, 6))) return "gif";
  return null;
}

function decode(data, label, limit) {
  if (typeof data !== "string" || !data) throw new StoreError(400, "Missing " + label + ".");
  const buffer = Buffer.from(data, "base64");
  if (!buffer.length) throw new StoreError(400, "Empty " + label + ".");
  if (buffer.length > limit) throw new StoreError(413, "The " + label + " is too large.");
  return buffer;
}

function baseName(name) {
  const base = String(name || "image")
    .replace(/\.[^.]+$/, "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return base || "image";
}

function uniqueBase(base) {
  let candidate = base;
  let n = 2;
  while (
    fs.existsSync(path.join(UPLOADS, "originals")) &&
    fs.readdirSync(path.join(UPLOADS, "originals")).some((file) => file.replace(/\.[^.]+$/, "") === candidate)
  ) {
    candidate = base + "-" + n++;
  }
  return candidate;
}

/**
 * payload: { name, width, height, original: base64, variants: [{ width, data }], social: base64 }
 * Returns an image object ready to drop into an article.
 */
function saveUpload(payload) {
  const original = decode(payload.original, "original image", MAX_ORIGINAL);
  const originalType = sniff(original);
  if (!originalType) throw new StoreError(415, "Only JPEG, PNG, WebP, AVIF or GIF images can be uploaded.");

  const variants = (Array.isArray(payload.variants) ? payload.variants : []).map((variant) => {
    const width = Number(variant.width);
    if (!Number.isInteger(width) || width < 50 || width > 4000) throw new StoreError(400, "Invalid image width.");
    const buffer = decode(variant.data, "resized image", MAX_VARIANT);
    if (sniff(buffer) !== "webp") throw new StoreError(415, "Resized copies must be WebP.");
    return { width, buffer };
  });
  if (!variants.length || variants.length > 6) throw new StoreError(400, "Expected between 1 and 6 resized copies.");
  const social = payload.social ? decode(payload.social, "social image", MAX_VARIANT) : null;
  if (social && sniff(social) !== "jpg") throw new StoreError(415, "The social image must be JPEG.");

  const base = uniqueBase(baseName(payload.name));
  fs.mkdirSync(path.join(UPLOADS, "originals"), { recursive: true });
  fs.writeFileSync(path.join(UPLOADS, "originals", base + "." + originalType), original);
  const meta = {
    originalName: String(payload.name || "").slice(0, 200),
    original: "assets/uploads/originals/" + base + "." + originalType,
    width: Number(payload.width) || null,
    height: Number(payload.height) || null,
    uploadedAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(UPLOADS, "originals", base + ".json"), JSON.stringify(meta, null, 2) + "\n");

  const sorted = variants.sort((a, b) => a.width - b.width);
  const image = { src: "", variants: [] };
  for (const variant of sorted) {
    const rel = "assets/uploads/" + base + "-" + variant.width + ".webp";
    fs.writeFileSync(path.join(ROOT, rel), variant.buffer);
    image.variants.push({ src: rel, width: variant.width });
  }
  const main = sorted.filter((v) => v.width <= 1600).pop() || sorted[0];
  image.src = "assets/uploads/" + base + "-" + main.width + ".webp";
  if (social) {
    const rel = "assets/uploads/" + base + "-social.jpg";
    fs.writeFileSync(path.join(ROOT, rel), social);
    image.social = rel;
  }
  return image;
}

module.exports = { imagesOf, listMedia, saveUpload };
