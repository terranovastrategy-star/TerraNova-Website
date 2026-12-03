/** Builds a preview page from the copy stored on the device, using the real site template. */
import { docsWithPrefix, getDoc } from "./ipad-db.js";
import { publicInsights } from "./ipad-model.js";

const DATA_SCRIPT = /<script src="(?:\.\.\/)?js\/insights-data\.js[^"]*"[^>]*><\/script>/;

function json(value) {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

async function records() {
  const rows = await docsWithPrefix("record:");
  return rows.map((row) => row.value.record);
}

async function shell(url) {
  const cache = await caches.open("cms-shell");
  try {
    const response = await fetch(url, { cache: "no-cache" });
    if (response.ok) {
      await cache.put(url, response.clone());
      return await response.text();
    }
  } catch (err) {
    // Offline: use the last copy.
  }
  const cached = await cache.match(url);
  if (cached) return cached.text();
  throw new Error("Connect once while online so the preview can be saved on this iPad.");
}

export async function previewHtml(kind, id, query) {
  const all = await records();
  const record = all.find((item) => item.id === id);
  if (!record) return new Response("This insight is not on this iPad yet.", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  let content = record.draft;
  const vid = query.get("version");
  if (vid) {
    const stored = await getDoc("version:" + id + "/" + vid);
    if (!stored) return new Response("That version is not on this iPad.", { status: 404 });
    content = stored.entry.content;
  }
  const servicesDoc = await getDoc("services");
  const services = (servicesDoc && servicesDoc.json) || {};
  const draft = Object.assign({}, content, { slug: content.slug || "untitled-draft" });
  const insights = publicInsights(all, { id, content: draft });
  const pageUrl = kind === "listing"
    ? location.origin + "/insights.html"
    : location.origin + "/insights/" + ((record.published && record.published.slug) || "article") + ".html";
  let html = await shell(pageUrl);
  if (kind === "article") {
    html = html.replace(/data-insight-id="[^"]*"/, 'data-insight-id="' + draft.slug + '"');
    html = html.replace(/<article\b[^>]*data-article-root[\s\S]*?<\/article>/, "<article data-article-root></article>");
  }
  const script = "<script>window.PS_SERVICES = " + json(services) + ";\nwindow.PS_INSIGHTS = " + json(insights) + ";</script>";
  if (!DATA_SCRIPT.test(html)) {
    return new Response("The page template no longer loads the insight catalog.", { status: 500, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
  html = html.replace(DATA_SCRIPT, () => script);
  html = html.replace(/<meta name="robots" content="[^"]*">/, '<meta name="robots" content="noindex, nofollow">');
  if (query.get("full") === "1") {
    html = html.replace("</body>", '<div style="position:fixed;left:16px;bottom:16px;z-index:9999;padding:6px 12px;border-radius:999px;background:#202220;color:#fff;font:500 12px/1.4 system-ui,sans-serif">CMS preview · not published</div></body>');
  }
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "X-Robots-Tag": "noindex" } });
}
