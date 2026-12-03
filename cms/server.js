/**
 * Insights CMS — local editorial server. Run from the site root:
 *
 *   node cms/server.js          then open http://127.0.0.1:8790/cms/
 *   node cms/server.js --open   also opens the browser
 *
 * Listens on 127.0.0.1 only. Serves the admin app (/cms/), its API (/api/),
 * draft previews, and the website files so previews use the real site.
 */
const http = require("http");
const fs = require("fs");
const path = require("path");
const { exec } = require("child_process");

const catalog = require("./lib/catalog");
const store = require("./lib/store");
const auth = require("./lib/auth");
const actions = require("./lib/actions");
const media = require("./lib/media");
const preview = require("./lib/preview");
const git = require("./lib/git");
const { CATEGORIES, LAYOUTS, TYPES } = require("./lib/validate");

const PORT = Number(process.env.CMS_PORT) || 8790;
const HOST = "127.0.0.1";
const ROOT = catalog.ROOT;
const ADMIN_DIR = __dirname;
const ALLOWED_HOSTS = new Set([HOST + ":" + PORT, "localhost:" + PORT]);
const BLOCKED_TOP = new Set(["cms", "cms-data", "node_modules", "docs", "presentation", "clients"]);
const MAX_JSON = 2 * 1024 * 1024;
const MAX_UPLOAD = 80 * 1024 * 1024;

const TYPES_CONTENT = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".pdf": "application/pdf",
  ".webmanifest": "application/manifest+json",
};

const ADMIN_CSP = [
  "default-src 'self'",
  "img-src 'self' data: blob:",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self'",
  "connect-src 'self' https://api.github.com",
  "frame-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

function send(res, status, body, headers) {
  res.writeHead(status, Object.assign({
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-store",
  }, headers));
  res.end(body);
}

function sendJson(res, status, value, headers) {
  send(res, status, JSON.stringify(value), Object.assign({ "Content-Type": "application/json; charset=utf-8" }, headers));
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new HttpError(413, "The request is too large."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!size) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (err) {
        reject(new HttpError(400, "The request body is not valid JSON."));
      }
    });
    req.on("error", reject);
  });
}

/** Resolves a URL path to a file inside `base`, or null if it escapes or does not exist. */
function resolveFile(base, urlPath) {
  let rel;
  try {
    rel = decodeURIComponent(urlPath);
  } catch (err) {
    return null;
  }
  if (rel.includes("\0")) return null;
  const full = path.resolve(base, "." + path.posix.normalize("/" + rel));
  if (full !== base && !full.startsWith(base + path.sep)) return null;
  return full;
}

function serveFile(res, file, extraHeaders) {
  fs.stat(file, (err, stat) => {
    if (err || !stat.isFile()) return send(res, 404, "Not found", { "Content-Type": "text/plain; charset=utf-8" });
    const type = TYPES_CONTENT[path.extname(file).toLowerCase()] || "application/octet-stream";
    res.writeHead(200, Object.assign({
      "Content-Type": type,
      "Content-Length": stat.size,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-cache",
    }, extraHeaders));
    fs.createReadStream(file).pipe(res);
  });
}

/** Website files, resolved the way Cloudflare Pages does (extensionless and folder URLs). */
function serveSite(req, res, pathname) {
  const top = pathname.split("/")[1] || "";
  if (top.startsWith(".") || BLOCKED_TOP.has(top)) return send(res, 404, "Not found");
  const base = resolveFile(ROOT, pathname);
  if (!base) return send(res, 404, "Not found");
  const candidates = pathname.endsWith("/")
    ? [path.join(base, "index.html")]
    : [base, base + ".html", path.join(base, "index.html")];
  const file = candidates.find((candidate) => {
    try {
      return fs.statSync(candidate).isFile();
    } catch (err) {
      return false;
    }
  });
  if (!file) return send(res, 404, "Not found", { "Content-Type": "text/plain; charset=utf-8" });
  serveFile(res, file);
}

function serveAdmin(res, pathname) {
  const rel = pathname.replace(/^\/cms\/?/, "") || "index.html";
  if (/^(server|cli)\.js$/.test(rel) || rel === "start-cms.cmd" || rel.startsWith("lib/") || rel.startsWith("github/")) {
    return send(res, 404, "Not found");
  }
  const file = resolveFile(ADMIN_DIR, "/" + rel);
  if (!file) return send(res, 404, "Not found");
  const headers = { "Content-Security-Policy": ADMIN_CSP, "X-Frame-Options": "DENY" };
  if (rel === "sw.js") headers["Service-Worker-Allowed"] = "/";
  serveFile(res, file, headers);
}

function requireAuth(req) {
  if (!auth.isAuthenticated(req)) throw new HttpError(401, "Please log in.");
}

/** Blocks cross-site requests: mutating calls need our header and a same-origin Origin. */
function checkMutation(req) {
  if (req.method === "GET" || req.method === "HEAD") return;
  if (req.headers["x-requested-with"] !== "cms") throw new HttpError(403, "Missing CMS request header.");
  const origin = req.headers.origin;
  if (origin && !ALLOWED_HOSTS.has(origin.replace(/^https?:\/\//, ""))) throw new HttpError(403, "Cross-site request refused.");
}

function meta() {
  const records = store.listRecords();
  const topics = new Set(["Natural Hazards", "Climate Risk", "Infrastructure", "Territorial Exposure", "Geopolitical Risk",
    "Operational Resilience", "Strategic Recovery", "Governance"]);
  const regions = new Set(["Europe", "Latin America", "North America", "Asia", "Middle East", "Africa"]);
  for (const record of records) {
    for (const content of [record.draft, record.published]) {
      if (!content) continue;
      (content.topics || []).forEach((topic) => topics.add(topic));
      (content.regions || []).forEach((region) => regions.add(region));
    }
  }
  let drift = false;
  try {
    const state = store.readState();
    const text = fs.readFileSync(catalog.CATALOG_FILE, "utf8");
    drift = Boolean(state.catalogHash) && state.catalogHash !== catalog.hash(text);
  } catch (err) {
    drift = false;
  }
  return {
    services: store.readServices(),
    types: TYPES,
    categories: CATEGORIES,
    layouts: LAYOUTS,
    topics: Array.from(topics).sort(),
    regions: Array.from(regions).sort(),
    drift,
    siteOrigin: "https://terranovastrategy.com",
  };
}

async function api(req, res, pathname, query) {
  checkMutation(req);
  const parts = pathname.replace(/^\/api\/?/, "").split("/").filter(Boolean);
  const method = req.method;
  const route = method + " /" + parts.map((part, i) => (i === 1 && parts[0] === "insights" ? ":id" : i === 3 && parts[2] === "versions" ? ":vid" : part)).join("/");

  if (route === "GET /session") {
    return sendJson(res, 200, { authenticated: auth.isAuthenticated(req), setupRequired: !auth.isConfigured() });
  }
  if (route === "POST /setup") {
    const body = await readBody(req, MAX_JSON);
    const result = auth.setup(body.passphrase);
    if (!result.ok) throw new HttpError(400, result.message);
    return sendJson(res, 200, { ok: true }, { "Set-Cookie": auth.sessionCookie(result.token) });
  }
  if (route === "POST /login") {
    const body = await readBody(req, MAX_JSON);
    const result = auth.login(body.passphrase);
    if (!result.ok) throw new HttpError(401, result.message);
    return sendJson(res, 200, { ok: true }, { "Set-Cookie": auth.sessionCookie(result.token) });
  }
  if (route === "POST /logout") {
    auth.logout(req);
    return sendJson(res, 200, { ok: true }, { "Set-Cookie": auth.clearCookie() });
  }

  requireAuth(req);
  const id = parts[1];
  const vid = parts[3];

  switch (route) {
    case "GET /meta":
      return sendJson(res, 200, meta());
    case "GET /insights":
      return sendJson(res, 200, { insights: store.listRecords().map(actions.summary) });
    case "POST /insights":
      return sendJson(res, 201, actions.create());
    case "GET /insights/:id":
      return sendJson(res, 200, actions.detail(store.getRecord(id)));
    case "PUT /insights/:id": {
      const body = await readBody(req, MAX_JSON);
      return sendJson(res, 200, actions.saveDraft(id, body.draft, body.revision));
    }
    case "DELETE /insights/:id":
      return sendJson(res, 200, actions.remove(id));
    case "POST /insights/:id/duplicate":
      return sendJson(res, 201, actions.duplicate(id));
    case "POST /insights/:id/validate":
      return sendJson(res, 200, actions.check(id));
    case "POST /insights/:id/publish": {
      const body = await readBody(req, MAX_JSON);
      return sendJson(res, 200, actions.publishInsight(id, body.revision));
    }
    case "POST /insights/:id/unpublish":
      return sendJson(res, 200, actions.unpublish(id));
    case "POST /insights/:id/discard": {
      const body = await readBody(req, MAX_JSON);
      return sendJson(res, 200, actions.discard(id, body.revision));
    }
    case "GET /insights/:id/versions":
      return sendJson(res, 200, { versions: store.listVersions(id) });
    case "POST /insights/:id/versions": {
      const body = await readBody(req, MAX_JSON);
      return sendJson(res, 201, actions.checkpoint(id, body.note));
    }
    case "GET /insights/:id/versions/:vid":
      return sendJson(res, 200, store.getVersion(id, vid));
    case "POST /insights/:id/versions/:vid/restore":
      return sendJson(res, 200, actions.restore(id, vid));
    case "GET /media":
      return sendJson(res, 200, { media: media.listMedia(store.listRecords()) });
    case "POST /media": {
      const body = await readBody(req, MAX_UPLOAD);
      return sendJson(res, 201, { image: media.saveUpload(body) });
    }
    case "POST /rebuild":
      return sendJson(res, 200, actions.rebuild([]));
    case "GET /deploy":
      return sendJson(res, 200, await git.status());
    case "POST /deploy": {
      const body = await readBody(req, MAX_JSON);
      return sendJson(res, 200, await git.goLive(body.message, body.files));
    }
    case "POST /sync":
      return sendJson(res, 200, await require("./lib/github-sync").sync());
    default:
      throw new HttpError(404, "Unknown API route.");
  }
}

function servePreview(req, res, kind, id, query) {
  if (!auth.isAuthenticated(req)) {
    return send(res, 401, "Log in to the CMS to see previews.", { "Content-Type": "text/plain; charset=utf-8" });
  }
  const record = store.getRecord(id);
  const vid = query.get("version");
  const content = vid ? store.getVersion(id, vid).content : record.draft;
  const options = { full: query.get("full") === "1" };
  const records = store.listRecords();
  const services = store.readServices();
  const html = kind === "listing"
    ? preview.listingPreview(record, content, records, services, options)
    : preview.articlePreview(record, content, records, services, options);
  send(res, 200, html, { "Content-Type": "text/html; charset=utf-8", "X-Frame-Options": "SAMEORIGIN", "X-Robots-Tag": "noindex" });
}

async function handle(req, res) {
  if (!ALLOWED_HOSTS.has(req.headers.host || "")) {
    return send(res, 421, "Open the CMS at http://" + HOST + ":" + PORT + "/cms/", { "Content-Type": "text/plain; charset=utf-8" });
  }
  const url = new URL(req.url, "http://" + req.headers.host);
  const pathname = url.pathname;
  try {
    if (pathname.startsWith("/api/")) return await api(req, res, pathname, url.searchParams);
    if (req.method !== "GET" && req.method !== "HEAD") throw new HttpError(405, "Method not allowed.");
    if (pathname === "/" ) return send(res, 302, "", { Location: "/cms/" });
    if (pathname === "/cms") return send(res, 302, "", { Location: "/cms/" });
    if (pathname.startsWith("/cms/")) return serveAdmin(res, pathname);
    let match = pathname.match(/^\/insights\/__preview--(in_[a-f0-9]{10})\.html$/);
    if (match) return servePreview(req, res, "article", match[1], url.searchParams);
    match = pathname.match(/^\/__preview-listing--(in_[a-f0-9]{10})\.html$/);
    if (match) return servePreview(req, res, "listing", match[1], url.searchParams);
    return serveSite(req, res, pathname);
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) console.error(err);
    if (pathname.startsWith("/api/")) {
      return sendJson(res, status, { error: status >= 500 && !err.status ? "Something went wrong: " + err.message : err.message, details: err.details });
    }
    return send(res, status, err.message, { "Content-Type": "text/plain; charset=utf-8" });
  }
}

function start() {
  if (!store.hasRecords()) {
    console.log("First run: importing the existing insights from js/insights-data.js …");
    require("child_process").execFileSync(process.execPath, [path.join(__dirname, "cli.js"), "import"], { stdio: "inherit", cwd: ROOT });
  }
  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      console.error(err);
      if (!res.headersSent) send(res, 500, "Server error");
    });
  });
  server.on("error", (err) => {
    if (err.code === "EADDRINUSE") {
      console.error("Port " + PORT + " is already in use. Is the CMS already running? Otherwise set CMS_PORT to another port.");
    } else {
      console.error(err);
    }
    process.exit(1);
  });
  server.listen(PORT, HOST, () => {
    const url = "http://" + HOST + ":" + PORT + "/cms/";
    console.log("Insights CMS running at " + url);
    console.log("Press Ctrl+C to stop.");
    if (process.argv.includes("--open")) {
      const command = process.platform === "win32" ? 'start "" "' + url + '"' : process.platform === "darwin" ? 'open "' + url + '"' : 'xdg-open "' + url + '"';
      exec(command);
    }
  });
}

start();
