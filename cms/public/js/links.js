import { h, btn, modal, statusBadge, TYPE_LABEL } from "./dom.js";

const SITE_PAGES = [
  ["/exposure-assessment", "Territorial Exposure Assessment"],
  ["/disruption-response", "Crisis Management and Business Continuity"],
  ["/territorial-recovery", "Strategic Territorial Recovery"],
  ["/about", "About"],
  ["/contact", "Contact"],
  ["/insights", "Insights listing"],
];

export function describeTarget(target, insights) {
  const internal = String(target || "").match(/^insight:(in_[a-f0-9]{10})$/);
  if (internal) {
    const item = insights.find((i) => i.id === internal[1]);
    return item ? "Insight: " + (item.title || "Untitled") : "Missing insight";
  }
  const page = SITE_PAGES.find(([href]) => href === target);
  return page ? "Page: " + page[1] : target;
}

/**
 * Asks for a link target. Resolves to "insight:<id>", a site path, a URL, or null.
 * Internal insight links are stored by id so they survive renames.
 */
export function linkDialog({ initial, insights, selfId, allowRemove }) {
  return new Promise((resolve) => {
    let result = null;
    const value = String(initial || "");
    const isInsight = /^insight:/.test(value);
    const isPage = SITE_PAGES.some(([href]) => href === value);
    let tab = isInsight || !value ? "insight" : isPage ? "page" : "url";
    let chosen = value;

    const tabs = h("div", { class: "tabs", role: "tablist" });
    const panel = h("div");
    const search = h("input", { class: "input", type: "search", placeholder: "Search insights by title", onInput: renderPanel });
    const url = h("input", { class: "input", type: "url", placeholder: "https://… or /contact", value: !isInsight && !isPage ? value : "" });
    url.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); apply(); } });

    function renderTabs() {
      tabs.replaceChildren(...[["insight", "Another insight"], ["page", "Site page"], ["url", "Web address"]].map(([id, label]) =>
        h("button", { type: "button", role: "tab", "aria-selected": String(tab === id), onClick: () => { tab = id; renderTabs(); renderPanel(); } }, label)));
    }

    function renderPanel() {
      if (tab === "insight") {
        const q = search.value.trim().toLowerCase();
        const items = insights.filter((i) => i.id !== selfId && (!q || (i.title || "").toLowerCase().includes(q)));
        panel.replaceChildren(
          h("div", { class: "field" }, search),
          h("div", { class: "picker" }, items.length ? items.map((item) => h("button", {
            type: "button",
            class: "picker__item" + (chosen === "insight:" + item.id ? " is-selected" : ""),
            onClick: () => { chosen = "insight:" + item.id; apply(); },
          }, h("span", { class: "related-item__text" },
            h("div", { class: "related-item__title" }, item.title || "Untitled insight"),
            h("div", { class: "related-item__sub" }, TYPE_LABEL[item.articleType] || "Insight")), statusBadge(item.status))) : h("div", { class: "empty" }, "No matching insights.")),
          h("p", { class: "field__hint" }, "Links to insights follow them if their URL changes. Unpublished insights must be published first."));
      } else if (tab === "page") {
        panel.replaceChildren(h("div", { class: "picker" }, SITE_PAGES.map(([href, label]) => h("button", {
          type: "button",
          class: "picker__item" + (chosen === href ? " is-selected" : ""),
          onClick: () => { chosen = href; apply(); },
        }, h("span", { class: "related-item__text" }, h("div", { class: "related-item__title" }, label), h("div", { class: "related-item__sub" }, href))))));
      } else {
        panel.replaceChildren(h("div", { class: "field" },
          h("label", { class: "field__label" }, "Address"), url,
          h("div", { class: "field__hint" }, "Full web address (https://…), an email (mailto:…), or a site path such as /contact.")));
        setTimeout(() => url.focus());
      }
    }

    function apply() {
      if (tab === "url") {
        const raw = url.value.trim();
        if (!raw) return;
        chosen = /^(https?:\/\/|mailto:|\/)/.test(raw) ? raw : "https://" + raw;
      }
      if (!chosen) return;
      result = chosen;
      m.close();
    }

    renderTabs();
    renderPanel();
    const m = modal({
      title: value ? "Edit link" : "Add link",
      size: "medium",
      body: h("div", null, tabs, panel),
      actions: [
        allowRemove && value ? btn("Remove link", () => { result = ""; m.close(); }, { variant: "danger" }) : null,
        h("span", { style: { flex: "1" } }),
        btn("Cancel", () => m.close()),
        btn("Apply", apply, { variant: "primary" }),
      ],
      onClose: () => resolve(result),
    });
  });
}
