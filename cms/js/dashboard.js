import { api } from "./api.js";
import { session } from "./app.js";
import { inSafariOnIos } from "./ipad.js";
import {
  h, fill, btn, icon, toast, confirmDialog, statusBadge, relativeTime, formatDate, formatDateTime,
  TYPE_LABEL, CATEGORY_LABEL, assetUrl,
} from "./dom.js";

const filters = { q: "", status: "all", type: "all", category: "all", sort: "updated" };

export async function renderDashboard(main) {
  const { insights } = await api.get("/insights");
  const meta = session.meta;

  const listHost = h("div");
  const stats = h("div", { class: "stats" });
  const search = h("input", {
    class: "input", type: "search", placeholder: "Search by title, slug or excerpt", value: filters.q,
    onInput: () => { filters.q = search.value; render(); },
  });

  const select = (key, options) => h("select", {
    class: "select",
    onChange: (event) => { filters[key] = event.target.value; render(); },
  }, options.map(([value, label]) => h("option", { value, selected: filters[key] === value }, label)));

  fill(main,
    inSafariOnIos() ? h("div", { class: "banner" }, icon("info"), "You are still in Safari. Add Insights to the Home Screen and open that icon. The app keeps its own drafts and does not need Safari to stay open.") : null,
    session.ipad && meta.conflicts && meta.conflicts.length ? h("div", { class: "banner" }, icon("alert"), h("div", null,
      "These were also changed on the other device, so this iPad kept its own copy: ", meta.conflicts.join(", "), ". Open one and save it to make this the copy that syncs.")) : null,
    session.ipad && meta.offline ? h("div", { class: "banner" }, icon("info"), "You are offline. Drafts stay on this iPad until you are online and tap Download & sync.") : null,
    meta.drift ? h("div", { class: "banner" }, icon("alert"), h("div", null,
      h("strong", null, "js/insights-data.js was edited outside the CMS. "),
      "Those edits will be overwritten on the next publish. To bring them into the CMS instead, stop the CMS and run ",
      h("code", null, "node cms/cli.js import --force"), ".")) : null,
    h("div", { class: "page__head" },
      h("div", null, h("h1", null, "Insights"), h("p", null, "Create, edit, preview and publish the articles on terranovastrategy.com/insights.")),
      h("div", { class: "btn-row" },
        btn(session.ipad ? "Download & sync" : "Sync with iPad", syncNow, { icon: "refresh" }),
        btn("New insight", createInsight, { icon: "plus", variant: "primary" }))),
    h("div", { class: "toolbar" },
      h("div", { class: "search" }, icon("search"), search),
      select("status", [["all", "All statuses"], ["published", "Published"], ["changed", "Unpublished changes"], ["draft", "Drafts"]]),
      select("type", [["all", "All types"]].concat(meta.types.map((t) => [t, TYPE_LABEL[t] || t]))),
      select("category", [["all", "All categories"]].concat(meta.categories.map((c) => [c, CATEGORY_LABEL[c] || c]))),
      select("sort", [["updated", "Last modified"], ["date", "Publication date"], ["title", "Title A–Z"]])),
    stats,
    listHost);
  render();

  async function syncNow() {
    try {
      const result = await api.post("/sync", {});
      const bits = [];
      if (result.pulled) bits.push(result.pulled + " updated from GitHub");
      if (result.pushed) bits.push(result.pushed + " sent to GitHub");
      if (result.conflicts && result.conflicts.length) bits.push("Kept the copy on this device for " + result.conflicts.join(", "));
      if (result.workflowError) bits.push(result.workflowError);
      toast(bits.join(". ") || "Already up to date.", { kind: "ok" });
      location.reload();
    } catch (err) {
      toast(err.message, { kind: "error" });
    }
  }

  function visible() {
    const q = filters.q.trim().toLowerCase();
    const list = insights.filter((item) =>
      (filters.status === "all" || item.status === filters.status) &&
      (filters.type === "all" || item.articleType === filters.type) &&
      (filters.category === "all" || item.category === filters.category) &&
      (!q || [item.title, item.slug, item.excerpt].join(" ").toLowerCase().includes(q)));
    const sorters = {
      updated: (a, b) => (a.updatedAt < b.updatedAt ? 1 : -1),
      date: (a, b) => ((a.date || "") < (b.date || "") ? 1 : -1),
      title: (a, b) => (a.title || "").localeCompare(b.title || ""),
    };
    return list.sort(sorters[filters.sort]);
  }

  function render() {
    const counts = { published: 0, changed: 0, draft: 0 };
    insights.forEach((item) => { counts[item.status] += 1; });
    fill(stats,
      h("span", null, h("strong", null, String(insights.length)), " insights"),
      h("span", null, h("strong", null, String(counts.published + counts.changed)), " live"),
      counts.changed ? h("span", null, h("strong", null, String(counts.changed)), " with unpublished changes") : null,
      h("span", null, h("strong", null, String(counts.draft)), counts.draft === 1 ? " draft" : " drafts"));

    const items = visible();
    if (!items.length) {
      listHost.replaceChildren(h("div", { class: "list" }, h("div", { class: "empty" },
        insights.length ? "No insights match these filters." : "No insights yet. Create the first one.")));
      return;
    }
    listHost.replaceChildren(h("div", { class: "list" },
      h("div", { class: "list__head" }, h("span"), h("span", null, "Insight"), h("span", null, "Status"), h("span", null, "Last modified"), h("span")),
      items.map(row)));
  }

  function row(item) {
    const open = () => { location.hash = "#/edit/" + item.id; };
    const thumb = item.hero
      ? h("img", { class: "row__thumb", src: assetUrl(item.hero), alt: "", loading: "lazy" })
      : h("div", { class: "row__thumb row__thumb--empty" }, icon("image"));
    const flags = [item.pinned && "Pinned", item.listingLead && "Listing lead", item.featured && "Featured"].filter(Boolean);
    return h("div", {
      class: "row",
      tabindex: "0",
      onClick: (event) => { if (!event.target.closest("button")) open(); },
      onKeydown: (event) => { if (event.key === "Enter" && event.target === event.currentTarget) open(); },
    },
    thumb,
    h("div", null,
      h("div", { class: "row__title" + (item.title ? "" : " is-untitled") }, item.title || "Untitled insight"),
      h("div", { class: "row__sub" },
        [TYPE_LABEL[item.articleType], CATEGORY_LABEL[item.category], item.date ? formatDate(item.date) : null].filter(Boolean).join(" · "),
        item.liveSlug ? " · /insights/" + item.liveSlug : "",
        flags.length ? h("span", { class: "row__flags" }, flags.map((f) => h("span", { class: "flag" }, f))) : null)),
    h("div", null, statusBadge(item.status)),
    h("div", { class: "row__date", title: formatDateTime(item.updatedAt) }, h("strong", null, relativeTime(item.updatedAt)),
      item.publishedAt ? "Published " + formatDate(item.publishedAt) : "Never published"),
    h("div", { class: "row__actions" },
      btn("", open, { icon: "eye", small: true, variant: "ghost", title: "Open in editor" }),
      btn("", () => duplicateInsight(item), { icon: "copy", small: true, variant: "ghost", title: "Duplicate" }),
      btn("", () => deleteInsight(item), { icon: "trash", small: true, variant: "ghost", title: "Delete" })));
  }

  async function createInsight() {
    try {
      const { record } = await api.post("/insights");
      location.hash = "#/edit/" + record.id;
    } catch (err) {
      toast(err.message, { kind: "error" });
    }
  }

  async function duplicateInsight(item) {
    try {
      const { record, summary } = await api.post("/insights/" + item.id + "/duplicate");
      insights.unshift(summary);
      render();
      toast("Duplicated as a new draft.", { kind: "ok", action: { label: "Open", run: () => { location.hash = "#/edit/" + record.id; } } });
    } catch (err) {
      toast(err.message, { kind: "error" });
    }
  }

  async function deleteInsight(item) {
    const live = item.status !== "draft";
    const ok = await confirmDialog({
      title: "Delete “" + (item.title || "Untitled insight") + "”?",
      message: h("div", null,
        live ? h("p", null, h("strong", null, "This insight is live. "), "Deleting it removes it from the website on the next go-live, and /insights/" + item.liveSlug + " will redirect to the Insights page.") : null,
        h("p", null, "The insight moves to the CMS trash (cms-data/trash) and can be recovered from there.")),
      confirmLabel: live ? "Unpublish and delete" : "Delete",
      danger: true,
    });
    if (!ok) return;
    try {
      await api.del("/insights/" + item.id);
      insights.splice(insights.indexOf(item), 1);
      render();
      toast(live ? "Deleted and removed from the local site. Use Go live to update the website." : "Deleted.", { kind: "ok" });
    } catch (err) {
      toast(err.message, { kind: "error" });
    }
  }
}
