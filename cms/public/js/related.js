import { h, btn, icon, makeSortable, moveItem, statusBadge, assetUrl, TYPE_LABEL } from "./dom.js";

const SHOWN = 3;

/**
 * Related insights are stored by permanent id (draft.relatedIds), so renaming
 * or moving an insight never breaks the link. The page shows the first three.
 */
export function relatedEditor({ draft, ctx }) {
  if (!Array.isArray(draft.relatedIds)) draft.relatedIds = [];
  const root = h("div", { dataset: { field: "relatedIds" } });
  const search = h("input", { class: "input", type: "search", placeholder: "Search insights by title to add…", onInput: renderPicker });
  const picker = h("div");
  const selectedHost = h("div");
  root.append(selectedHost,
    h("div", { class: "field" }, search),
    picker,
    h("div", { class: "btn-row", style: { marginTop: "0.75rem" } },
      btn("Show in preview", () => ctx.scrollPreviewTo(".ed-more"), { small: true, icon: "eye" })));
  renderSelected();
  renderPicker();
  return root;

  function byId(id) {
    return ctx.insights.find((item) => item.id === id);
  }

  function thumb(item) {
    return item && item.hero ? h("img", { src: assetUrl(item.hero), alt: "" }) : h("div", { class: "row__thumb--empty" }, icon("image"));
  }

  function renderSelected() {
    draft.relatedIds = draft.relatedIds.filter((id) => id !== ctx.id);
    if (!draft.relatedIds.length) {
      selectedHost.replaceChildren(h("p", { class: "field__hint", style: { marginTop: "0" } },
        "None selected. The page then shows the three highest-ranked insights automatically."));
      return;
    }
    const list = h("div", { class: "related-list" });
    draft.relatedIds.forEach((id, index) => {
      if (index === SHOWN) list.append(h("div", { class: "related-cut" }, "Below this line: saved but not shown (the page shows the first " + SHOWN + ")"));
      const item = byId(id);
      list.append(h("div", { class: "related-item" },
        h("span", { class: "block__grip", title: "Drag to reorder" }, icon("grip")),
        thumb(item),
        h("div", { class: "related-item__text" },
          h("div", { class: "related-item__title" }, item ? item.title || "Untitled insight" : "Deleted insight"),
          h("div", { class: "related-item__sub" }, item ? (TYPE_LABEL[item.articleType] || "Insight") + (item.status === "draft" ? " · not published, will not appear yet" : "") : "Will be ignored")),
        item ? statusBadge(item.status) : null,
        btn("", () => move(index, -1), { icon: "up", small: true, variant: "ghost", title: "Move up", disabled: index === 0 }),
        btn("", () => move(index, 1), { icon: "down", small: true, variant: "ghost", title: "Move down", disabled: index === draft.relatedIds.length - 1 }),
        btn("", () => { draft.relatedIds.splice(index, 1); changed(); }, { icon: "close", small: true, variant: "ghost", title: "Remove" })));
    });
    makeSortable(list, ".related-item", ".block__grip", (from, to) => {
      moveItem(draft.relatedIds, from, to);
      changed();
    });
    selectedHost.replaceChildren(list);
  }

  function renderPicker() {
    const q = search.value.trim().toLowerCase();
    const options = ctx.insights.filter((item) => item.id !== ctx.id && !draft.relatedIds.includes(item.id) &&
      (!q || (item.title || "").toLowerCase().includes(q)));
    if (!q && document.activeElement !== search) {
      picker.replaceChildren();
      return;
    }
    picker.replaceChildren(h("div", { class: "picker" }, options.length ? options.map((item) => h("button", {
      type: "button",
      class: "picker__item",
      onClick: () => { draft.relatedIds.push(item.id); search.value = ""; changed(); search.focus(); },
    }, thumb(item), h("span", { class: "related-item__text" },
      h("div", { class: "related-item__title" }, item.title || "Untitled insight"),
      h("div", { class: "related-item__sub" }, TYPE_LABEL[item.articleType] || "Insight")), statusBadge(item.status))) : h("div", { class: "empty" }, "No other insights match.")));
  }

  function move(index, delta) {
    const to = index + delta;
    if (to < 0 || to >= draft.relatedIds.length) return;
    moveItem(draft.relatedIds, index, to);
    changed();
  }

  function changed() {
    ctx.changed();
    renderSelected();
    renderPicker();
  }

  search.addEventListener("focus", renderPicker);
}
