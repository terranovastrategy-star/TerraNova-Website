/**
 * Draft previews rendered by the public site itself: a real article (or
 * listing) page with the catalog script swapped for draft data. The site's
 * own insights-app.js, main.js and styles.css do all the rendering.
 */
const fs = require("fs");
const path = require("path");
const catalog = require("./catalog");

const ROOT = catalog.ROOT;
const PLACEHOLDER_SLUG = "untitled-draft";
const DATA_SCRIPT = /<script src="(?:\.\.\/)?js\/insights-data\.js[^"]*"[^>]*><\/script>/;

function json(value) {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

function dataScript(services, insights) {
  return "<script>window.PS_SERVICES = " + json(services) + ";\nwindow.PS_INSIGHTS = " + json(insights) + ";</script>" +
    "<script>document.addEventListener(\"submit\", function (event) { event.preventDefault(); event.stopImmediatePropagation(); " +
    "window.alert(\"Forms are disabled in the CMS preview.\"); }, true);</script>";
}

function badge() {
  return '<div style="position:fixed;left:16px;bottom:16px;z-index:9999;padding:6px 12px;border-radius:999px;' +
    'background:#202220;color:#fff;font:500 12px/1.4 system-ui,sans-serif;letter-spacing:.02em;pointer-events:none;' +
    'box-shadow:0 4px 16px rgba(0,0,0,.18)">CMS preview · not published</div>';
}

function previewContent(content) {
  return Object.assign({}, content, { slug: content.slug || PLACEHOLDER_SLUG });
}

function articleShell(record) {
  const candidates = [];
  if (record.published && record.published.slug) candidates.push(record.published.slug);
  const files = fs.readdirSync(path.join(ROOT, "insights")).filter((name) => /\.html$/.test(name));
  for (const name of files) {
    const slug = name.replace(/\.html$/, "");
    if (!["index", "article", "flood-exposure-beyond-the-hazard-map"].includes(slug)) candidates.push(slug);
  }
  for (const slug of candidates) {
    const file = path.join(ROOT, "insights", slug + ".html");
    if (fs.existsSync(file) && /data-article-root/.test(fs.readFileSync(file, "utf8"))) return file;
  }
  return path.join(ROOT, "insights", "article.html");
}

function inject(html, services, insights, full) {
  if (!DATA_SCRIPT.test(html)) throw new Error("The page template no longer loads js/insights-data.js.");
  html = html.replace(DATA_SCRIPT, () => dataScript(services, insights));
  html = html.replace(/<meta name="robots" content="[^"]*">/, '<meta name="robots" content="noindex, nofollow">');
  if (full) html = html.replace("</body>", badge() + "\n</body>");
  return html;
}

/** Article preview for one record, using `content` (its draft or a version). */
function articlePreview(record, content, records, services, options) {
  const draft = previewContent(content);
  const insights = catalog.publicCatalog(records, { id: record.id, content: draft });
  let html = fs.readFileSync(articleShell(record), "utf8");
  if (/data-insight-id="[^"]*"/.test(html)) {
    html = html.replace(/data-insight-id="[^"]*"/, 'data-insight-id="' + draft.slug + '"');
  } else {
    html = html.replace("data-article-page", 'data-article-page data-insight-id="' + draft.slug + '"');
  }
  html = html.replace(/<article\b[^>]*data-article-root[\s\S]*?<\/article>/, "<article data-article-root></article>");
  return inject(html, services, insights, options && options.full);
}

/** Listing page preview with the draft shown as if it were published. */
function listingPreview(record, content, records, services, options) {
  const insights = catalog.publicCatalog(records, { id: record.id, content: previewContent(content) });
  const html = fs.readFileSync(path.join(ROOT, "insights.html"), "utf8");
  return inject(html, services, insights, options && options.full);
}

module.exports = { articlePreview, listingPreview };
