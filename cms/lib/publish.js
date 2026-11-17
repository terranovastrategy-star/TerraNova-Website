/**
 * Writes published content into the public site: the catalog, article page
 * shells, redirects for renamed/unpublished URLs, the sitemap and cache
 * versions, then runs the existing js/build-insights-html.js.
 */
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const catalog = require("./catalog");
const store = require("./store");

const ROOT = catalog.ROOT;
const INSIGHTS_DIR = path.join(ROOT, "insights");
const SITE_ORIGIN = "https://terranovastrategy.com";
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PROTECTED = new Set(["index", "article", "flood-exposure-beyond-the-hazard-map"]);
const SKIP_DIRS = new Set([".git", "node_modules", "cms", "cms-data", "assets", "documents", "docs", "presentation", "clients", "includes"]);
const REDIRECTS_FILE = path.join(ROOT, "_redirects");
const REDIRECTS_BEGIN = "# BEGIN Insights CMS redirects (managed by the CMS; do not edit by hand)";
const REDIRECTS_END = "# END Insights CMS redirects";

function today() {
  return new Date().toISOString().slice(0, 10);
}

function readText(file) {
  return fs.readFileSync(file, "utf8");
}

/** Writes text keeping the file's existing line endings. */
function writeText(file, text) {
  let eol = "\n";
  try {
    if (readText(file).includes("\r\n")) eol = "\r\n";
  } catch (err) {}
  const normalised = text.replace(/\r\n/g, "\n");
  fs.writeFileSync(file, eol === "\r\n" ? normalised.replace(/\n/g, "\r\n") : normalised);
}

function siteHtmlFiles(dir, out) {
  const list = out || [];
  for (const entry of fs.readdirSync(dir || ROOT, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const full = path.join(dir || ROOT, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name) && !entry.name.endsWith("_files")) siteHtmlFiles(full, list);
    } else if (entry.name.endsWith(".html")) {
      list.push(full);
    }
  }
  return list;
}

/** Raises the ?v= cache number of one asset across every page that loads it. */
function bumpAssetVersion(asset) {
  const pattern = new RegExp(asset.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\?v=(\\d+)", "g");
  const files = siteHtmlFiles();
  let max = 0;
  for (const file of files) {
    for (const match of readText(file).matchAll(pattern)) max = Math.max(max, Number(match[1]));
  }
  const next = max + 1;
  for (const file of files) {
    const text = readText(file);
    if (text.includes(asset + "?v=")) fs.writeFileSync(file, text.replace(pattern, asset + "?v=" + next));
  }
  return next;
}

function shellFile(slug) {
  return path.join(INSIGHTS_DIR, slug + ".html");
}

/** New articles get a page shell copied from an existing article; the build fills it in. */
function ensureShell(slug, templateSlugs) {
  if (!SLUG.test(slug) || PROTECTED.has(slug)) throw new Error("Refusing to create a page for slug: " + slug);
  const target = shellFile(slug);
  if (fs.existsSync(target)) return false;
  const template = templateSlugs.map(shellFile).find((file) => file !== target && fs.existsSync(file));
  if (!template) throw new Error("No existing article page to use as a template.");
  let html = readText(template);
  html = html.replace(/data-insight-id="[^"]*"/, 'data-insight-id="' + slug + '"');
  fs.writeFileSync(target, html);
  return true;
}

function removePages(slug) {
  if (!SLUG.test(slug) || PROTECTED.has(slug)) return false;
  let removed = false;
  const file = shellFile(slug);
  if (fs.existsSync(file)) {
    fs.unlinkSync(file);
    removed = true;
  }
  const dir = path.join(INSIGHTS_DIR, slug);
  const index = path.join(dir, "index.html");
  if (fs.existsSync(index)) {
    fs.unlinkSync(index);
    removed = true;
  }
  if (fs.existsSync(dir) && !fs.readdirSync(dir).length) fs.rmdirSync(dir);
  return removed;
}

/** Old slug -> new slug ("" means the Insights listing). Chains collapse to the final target. */
function settleRedirects(redirects, liveSlugs) {
  const live = new Set(liveSlugs);
  const out = {};
  for (const from of Object.keys(redirects)) {
    if (live.has(from) || !SLUG.test(from)) continue;
    let to = redirects[from];
    const seen = new Set([from]);
    while (to && !live.has(to) && redirects[to] !== undefined && !seen.has(to)) {
      seen.add(to);
      to = redirects[to];
    }
    out[from] = to && live.has(to) ? to : "";
  }
  return out;
}

function writeRedirects(redirects) {
  const lines = Object.keys(redirects).sort().map((from) => {
    const to = redirects[from];
    const source = ("/insights/" + from).padEnd(55);
    return to ? source + " /insights/" + to + "  301" : source + " /insights  302";
  });
  const block = [REDIRECTS_BEGIN].concat(lines, [REDIRECTS_END]).join("\n");
  let text = readText(REDIRECTS_FILE).replace(/\r\n/g, "\n");
  const pattern = new RegExp(REDIRECTS_BEGIN.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "[\\s\\S]*?" + REDIRECTS_END);
  if (pattern.test(text)) {
    text = lines.length ? text.replace(pattern, block) : text.replace(pattern, "").replace(/\n{3,}/g, "\n\n");
  } else if (lines.length) {
    text = text.replace(/\n*$/, "\n") + block + "\n";
  }
  writeText(REDIRECTS_FILE, text.replace(/\n*$/, "\n"));
}

/** Rewrites the article entries of sitemap.xml, keeping lastmod for untouched articles. */
function updateSitemap(articles, touchedSlugs) {
  const file = path.join(ROOT, "sitemap.xml");
  let xml = readText(file).replace(/\r\n/g, "\n");
  const blockRe = /  <url>\n    <loc>([^<]+)<\/loc>\n    <lastmod>([^<]*)<\/lastmod>[\s\S]*?<\/url>\n/g;
  const existing = {};
  xml = xml.replace(blockRe, (block, loc, lastmod) => {
    const match = loc.match(/^https:\/\/terranovastrategy\.com\/insights\/([^/]+)$/);
    if (!match) return block;
    existing[match[1]] = lastmod;
    return "\u0000";
  });
  const touched = new Set(touchedSlugs || []);
  const stamp = today();
  const entries = articles.map((article) => {
    const lastmod = touched.has(article.slug) || !existing[article.slug]
      ? stamp
      : existing[article.slug];
    return "  <url>\n    <loc>" + SITE_ORIGIN + "/insights/" + article.slug + "</loc>\n    <lastmod>" + lastmod +
      "</lastmod>\n    <changefreq>monthly</changefreq>\n    <priority>0.7</priority>\n  </url>\n";
  }).join("");
  if (xml.includes("\u0000")) {
    xml = xml.replace("\u0000", entries).replace(/\u0000/g, "");
  } else {
    xml = xml.replace("</urlset>", entries + "</urlset>");
  }
  if (touched.size) {
    xml = xml.replace(/(<loc>https:\/\/terranovastrategy\.com\/insights<\/loc>\n    <lastmod>)[^<]*(<\/lastmod>)/, "$1" + stamp + "$2");
  }
  writeText(file, xml);
}

function runBuild() {
  return execFileSync(process.execPath, [path.join(ROOT, "js", "build-insights-html.js")], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 120000,
  }).trim();
}

let busy = false;

/**
 * Regenerates the public site from published records.
 * `touched` lists slugs whose sitemap lastmod should become today.
 */
function publishSite(options) {
  if (busy) throw new store.StoreError(409, "Another publish is still running. Try again in a moment.");
  busy = true;
  try {
    const touched = (options && options.touched) || [];
    const records = store.listRecords();
    const services = store.readServices();
    const state = store.readState();
    const previous = state.publishedSlugs || catalog.readCatalogFile().insights.map((item) => item.slug);

    const text = catalog.buildCatalog(records, services, catalog.detectEol());
    fs.writeFileSync(catalog.CATALOG_FILE, text);
    const articles = catalog.evaluate(text).insights;
    const live = articles.map((item) => item.slug);

    const removed = previous.filter((slug) => !live.includes(slug)).filter(removePages);
    const created = live.filter((slug) => ensureShell(slug, previous.concat(live)));
    const redirects = settleRedirects(state.redirects || {}, live);
    writeRedirects(redirects);
    updateSitemap(articles, touched);
    const version = bumpAssetVersion("insights-data.js");
    const log = runBuild();

    store.writeState({
      catalogHash: catalog.hash(text),
      publishedSlugs: live,
      redirects,
      lastPublishAt: new Date().toISOString(),
    });
    return { created, removed, redirects, dataVersion: version, log };
  } finally {
    busy = false;
  }
}

function addRedirect(from, to) {
  if (!from || from === to) return;
  const state = store.readState();
  const redirects = Object.assign({}, state.redirects || {});
  redirects[from] = to || "";
  store.writeState({ redirects });
}

module.exports = { addRedirect, bumpAssetVersion, publishSite, settleRedirects, today };
