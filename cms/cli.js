/**
 * Insights CMS maintenance commands. Run from the site root:
 *
 *   node cms/cli.js import [--force]  copy js/insights-data.js into cms-data/
 *   node cms/cli.js check             confirm cms-data/ regenerates the live catalog
 *   node cms/cli.js generate          rewrite js/insights-data.js from published content
 *   node cms/cli.js publish-site      rebuild the public site from CMS_DATA_DIR (used by GitHub)
 *   node cms/cli.js github-init       create the private store and upload the current insights
 *   node cms/cli.js github-sync       download iPad edits, then upload insights changed on this computer
 */
const fs = require("fs");
const catalog = require("./lib/catalog");
const store = require("./lib/store");

function importCatalog(force) {
  if (store.hasRecords()) {
    if (!force) {
      throw new Error("cms-data/ already has insights. Use --force to move them to cms-data/trash/ and re-import.");
    }
    for (const record of store.listRecords()) store.trashRecord(record.id);
  }
  const source = fs.readFileSync(catalog.CATALOG_FILE, "utf8");
  const { services, insights } = catalog.evaluate(source);
  const slugToId = {};
  for (const article of insights) slugToId[article.slug] = store.newId();

  const stamp = new Date().toISOString();
  insights.forEach((article, index) => {
    const content = catalog.toContent(article, slugToId);
    const missing = (article.relatedArticles || []).filter((slug) => !slugToId[slug]);
    if (missing.length) console.warn("  " + article.slug + ": dropped unknown related slugs " + missing.join(", "));
    const id = slugToId[article.slug];
    store.createRecord(content, {
      id,
      order: index,
      published: JSON.parse(JSON.stringify(content)),
      publishedAt: stamp,
    });
    store.addVersion(id, "import", content, "Imported from js/insights-data.js");
  });
  store.writeServices(services);
  store.writeState({ importedAt: stamp, catalogHash: catalog.hash(source) });
  console.log("Imported " + insights.length + " insights into " + store.DATA);
}

function generated() {
  return catalog.buildCatalog(store.listRecords(), store.readServices(), catalog.detectEol());
}

function check() {
  if (!store.hasRecords()) throw new Error("cms-data/ is empty. Run: node cms/cli.js import");
  const current = fs.readFileSync(catalog.CATALOG_FILE, "utf8");
  const problems = catalog.compareCatalogs(catalog.evaluate(current), catalog.evaluate(generated()));
  const state = store.readState();
  if (state.catalogHash && state.catalogHash !== catalog.hash(current)) {
    console.warn("js/insights-data.js was edited outside the CMS since the last import or publish.");
  }
  if (problems.length) {
    console.error("The CMS store does not match js/insights-data.js:\n  " + problems.join("\n  "));
    process.exitCode = 1;
    return;
  }
  const count = store.listRecords().filter((record) => record.published).length;
  console.log("OK: the CMS store regenerates all " + count + " published insights exactly.");
}

function generate() {
  const text = generated();
  fs.writeFileSync(catalog.CATALOG_FILE, text);
  store.writeState({ catalogHash: catalog.hash(text), generatedAt: new Date().toISOString() });
  console.log("Wrote " + catalog.CATALOG_FILE);
}

function publishSiteCommand() {
  const publish = require("./lib/publish");
  const touched = String(process.env.CMS_TOUCHED_SLUGS || "").split(",").map((slug) => slug.trim()).filter(Boolean);
  const result = publish.publishSite({ touched });
  console.log(result.log || "Site rebuilt.");
  if (result.created.length) console.log("Created pages: " + result.created.join(", "));
  if (result.removed.length) console.log("Removed pages: " + result.removed.join(", "));
}

const [command, flag] = process.argv.slice(2);
const commands = {
  import: () => importCatalog(flag === "--force"),
  check,
  generate,
  "publish-site": publishSiteCommand,
  "github-init": () => require("./lib/github-sync").init(),
  "github-sync": async () => {
    const result = await require("./lib/github-sync").sync();
    console.log("Downloaded " + result.pulled + ". Uploaded " + result.pushed + ".");
    if (result.conflicts.length) console.log("Left local files in place: " + result.conflicts.join(", "));
    if (result.workflowError) console.log(result.workflowError);
  },
};

try {
  if (!commands[command]) {
    console.log("Usage: node cms/cli.js <import [--force] | check | generate | publish-site | github-init | github-sync>");
    process.exitCode = 1;
  } else {
    Promise.resolve(commands[command]()).catch((err) => {
      console.error(err.message || err);
      process.exitCode = 1;
    });
  }
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
