import { getBlob, getDoc } from "./js/ipad-db.js";
import { previewHtml } from "./js/ipad-preview.js";

const CACHE = "cms-ipad-2";
const SHELL = [
  "/cms/",
  "/cms/index.html",
  "/cms/admin.css",
  "/cms/manifest.webmanifest",
  "/cms/js/api.js",
  "/cms/js/app.js",
  "/cms/js/blocks.js",
  "/cms/js/dashboard.js",
  "/cms/js/deploy.js",
  "/cms/js/dom.js",
  "/cms/js/editor.js",
  "/cms/js/fields.js",
  "/cms/js/history.js",
  "/cms/js/images.js",
  "/cms/js/ipad.js",
  "/cms/js/ipad-db.js",
  "/cms/js/ipad-github.js",
  "/cms/js/ipad-model.js",
  "/cms/js/ipad-preview.js",
  "/cms/js/links.js",
  "/cms/js/related.js",
  "/cms/js/richtext.js",
  "/assets/fonts/inter-latin.woff2",
  "/assets/brand/terranova-logo.webp",
  "/assets/brand/terranova-logo-light.webp",
  "/css/styles.css",
  "/js/insights-app.js",
  "/js/main.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then(async (cache) => {
    await Promise.all(SHELL.map((url) => cache.add(url).catch(() => {})));
  }).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(route(event.request, url));
});

async function ipadOn() {
  const meta = await getDoc("meta");
  return Boolean(meta && meta.ipad && meta.token);
}

function isShell(url) {
  return url.pathname.startsWith("/cms/") || url.pathname === "/cms" || url.pathname.startsWith("/css/") || url.pathname.startsWith("/js/") || url.pathname.startsWith("/assets/");
}

async function route(request, url) {
  if (await ipadOn()) {
    const article = url.pathname.match(/^\/insights\/__preview--(in_[a-f0-9]{10})\.html$/);
    const listing = url.pathname.match(/^\/__preview-listing--(in_[a-f0-9]{10})\.html$/);
    if (article) return previewHtml("article", article[1], url.searchParams);
    if (listing) return previewHtml("listing", listing[1], url.searchParams);
    if (url.pathname.startsWith("/assets/uploads/")) {
      const blob = await getBlob(url.pathname.replace(/^\//, "").split("?")[0]);
      if (blob) return new Response(blob, { headers: { "Content-Type": blob.type || "application/octet-stream" } });
    }
  }
  if (request.method !== "GET") return fetch(request);
  const cached = await caches.match(request, { ignoreSearch: true });
  try {
    const response = await fetch(request);
    if (response.ok && isShell(url)) {
      const cache = await caches.open(CACHE);
      cache.put(request, response.clone());
    }
    return response;
  } catch (err) {
    if (cached) return cached;
    if (url.pathname === "/cms" || url.pathname.startsWith("/cms/")) {
      const fallback = await caches.match("/cms/index.html");
      if (fallback) return fallback;
    }
    throw err;
  }
}
