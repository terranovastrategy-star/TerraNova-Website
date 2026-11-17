import { h, btn, icon, modal, makeSortable, moveItem, confirmDialog } from "./dom.js";
import { textInput } from "./fields.js";
import { richText } from "./richtext.js";
import { imageField } from "./images.js";
import { linkDialog, describeTarget } from "./links.js";

/**
 * Block types offered by the editor. Each maps to an existing site layout;
 * text-image, image-text and full-image render identically on the site, so
 * stored layout values are kept exactly as they are unless the user changes them.
 */
const BLOCK_TYPES = [
  { id: "text", label: "Text", hint: "Heading and paragraphs", make: () => ({ title: "", layout: "text", text: "" }) },
  { id: "text-image", label: "Text with image", hint: "Paragraphs followed by an image", make: () => ({ title: "", layout: "text-image", text: "", image: { src: "", alt: "", caption: "" } }) },
  { id: "full-image", label: "Image", hint: "A single image with caption", make: () => ({ layout: "full-image", image: { src: "", alt: "", caption: "" } }) },
  { id: "two-images", label: "Image pair", hint: "Two images side by side", make: () => ({ layout: "two-images", image: { src: "", alt: "", caption: "" }, imageSecondary: { src: "", alt: "", caption: "" } }) },
  { id: "key-thought", label: "Key thought", hint: "Highlighted quote with accent line", make: () => ({ layout: "key-thought", quote: "" }) },
];

const KIND_OPTIONS = {
  section: [["text", "Text"], ["text-image", "Text with image"], ["image-text", "Text with image (alt.)"], ["full-image", "Image"]],
  pair: [["two-images", "Image pair"], ["before-after", "Before / after"]],
};

function kindOf(layout) {
  if (layout === "key-thought" || layout === "quote") return "thought";
  if (layout === "two-images" || layout === "before-after") return "pair";
  return "section";
}

function summaryOf(section) {
  if (kindOf(section.layout) === "thought") return section.quote || "Empty key thought";
  const text = Array.isArray(section.text) ? section.text[0] : section.text;
  return section.title || (text ? String(text).replace(/\[([^\]]+)\]\([^)]+\)/g, "$1") : "") || (section.image && section.image.alt) || "Empty block";
}

function chooseBlockType() {
  return new Promise((resolve) => {
    let result = null;
    const m = modal({
      title: "Add a block",
      size: "medium",
      body: h("div", { class: "add-menu" }, BLOCK_TYPES.map((type) => h("button", {
        type: "button",
        onClick: () => { result = type.make(); m.close(); },
      }, h("strong", null, type.label), h("span", null, type.hint)))),
      onClose: () => resolve(result),
    });
  });
}

export function blocksEditor({ draft, ctx }) {
  if (!Array.isArray(draft.sections)) draft.sections = [];
  const collapsed = new WeakSet();
  const root = h("div", { dataset: { field: "sections" } });
  render();
  return root;

  function render() {
    const list = h("div", { class: "blocks" });
    draft.sections.forEach((section, index) => {
      if (index > 0) list.append(h("div", { class: "inserter inserter--between" }, btn("", () => insert(index), { icon: "plus", small: true, title: "Insert a block here" })));
      list.append(block(section, index));
    });
    makeSortable(list, ".block", ".block__grip", (from, to) => {
      moveItem(draft.sections, from, to);
      ctx.changed();
      render();
    });
    root.replaceChildren(list,
      h("div", { class: "inserter", style: { marginTop: draft.sections.length ? "0.75rem" : "0" } },
        btn("Add block", () => insert(draft.sections.length), { icon: "plus" })));
  }

  async function insert(index) {
    const section = await chooseBlockType();
    if (!section) return;
    draft.sections.splice(index, 0, section);
    ctx.changed();
    render();
    const blocks = root.querySelectorAll(".block");
    if (blocks[index]) blocks[index].scrollIntoView({ behavior: "smooth", block: "center" });
  }

  function move(index, delta) {
    const to = index + delta;
    if (to < 0 || to >= draft.sections.length) return;
    moveItem(draft.sections, index, to);
    ctx.changed();
    render();
  }

  async function remove(index) {
    const section = draft.sections[index];
    const hasContent = summaryOf(section) !== "Empty block" && summaryOf(section) !== "Empty key thought";
    if (hasContent && !(await confirmDialog({ title: "Delete this block?", message: "“" + summaryOf(section).slice(0, 120) + "”", confirmLabel: "Delete block", danger: true }))) return;
    draft.sections.splice(index, 1);
    ctx.changed();
    render();
  }

  function duplicate(index) {
    draft.sections.splice(index + 1, 0, JSON.parse(JSON.stringify(draft.sections[index])));
    ctx.changed();
    render();
  }

  function block(section, index) {
    const kind = kindOf(section.layout);
    const typeControl = kind === "thought"
      ? h("span", { class: "block__type" }, "Key thought")
      : h("span", { class: "block__type" }, h("select", {
        "aria-label": "Block type",
        onChange: (event) => {
          section.layout = event.target.value;
          if (section.layout === "full-image" && !section.image) section.image = { src: "", alt: "", caption: "" };
          ctx.changed();
          render();
        },
      }, KIND_OPTIONS[kind]
        .filter(([value]) => value !== "image-text" || section.layout === "image-text")
        .map(([value, label]) => h("option", { value, selected: (section.layout || "text") === value }, label))));

    const el = h("div", { class: "block" + (kind === "thought" ? " block--thought" : "") + (collapsed.has(section) ? " is-collapsed" : ""), dataset: { field: "sections." + index } });
    const head = h("div", { class: "block__head" },
      h("span", { class: "block__grip", title: "Drag to reorder" }, icon("grip")),
      typeControl,
      h("span", { class: "block__summary" }, collapsed.has(section) ? summaryOf(section) : ""),
      btn("", () => move(index, -1), { icon: "up", small: true, variant: "ghost", title: "Move up", disabled: index === 0 }),
      btn("", () => move(index, 1), { icon: "down", small: true, variant: "ghost", title: "Move down", disabled: index === draft.sections.length - 1 }),
      btn("", () => duplicate(index), { icon: "copy", small: true, variant: "ghost", title: "Duplicate block" }),
      btn("", () => { collapsed.has(section) ? collapsed.delete(section) : collapsed.add(section); render(); }, { icon: collapsed.has(section) ? "down" : "up", small: true, variant: "ghost", title: collapsed.has(section) ? "Expand" : "Collapse" }),
      btn("", () => remove(index), { icon: "trash", small: true, variant: "ghost", title: "Delete block" }));
    el.append(head, h("div", { class: "block__body" }, body(section, index, kind)));
    return el;
  }

  function body(section, index, kind) {
    const at = "sections." + index;
    if (kind === "thought") {
      if (section.quote === undefined && section.text) section.quote = Array.isArray(section.text) ? section.text[0] : section.text;
      return textInput({ label: "Quote", obj: section, key: "quote", ctx, multiline: true, rows: 3, field: at + ".quote",
        placeholder: "One sentence the reader should remember.", hint: "Shown as a highlighted quote with the red accent line." });
    }
    const parts = [
      textInput({ label: "Section heading", obj: section, key: "title", ctx, field: at + ".title", placeholder: kind === "pair" || section.layout === "full-image" ? "Optional" : "e.g. What the water closed" }),
      h("div", { class: "field", dataset: { field: at + ".text" } },
        h("label", { class: "field__label" }, "Paragraphs"),
        richText({ obj: section, key: "text", ctx, placeholder: section.layout === "full-image" || kind === "pair" ? "Optional text above the image" : "Write the section…" })),
    ];

    if (kind === "pair") {
      parts.push(h("div", { class: "subsection" },
        h("div", { class: "subsection__head" }, h("span", null, "Images"),
          btn("Swap", () => { const first = section.image; section.image = section.imageSecondary; section.imageSecondary = first; ctx.changed(); render(); }, { small: true, icon: "swap" })),
        h("div", { class: "pair-grid" },
          imageField({ owner: section, key: "image", ctx, field: at + ".image", required: true, crops: [{ label: "Left · 4:3", ratio: "4 / 3" }] }),
          imageField({ owner: section, key: "imageSecondary", ctx, field: at + ".imageSecondary", required: true, crops: [{ label: "Right · 4:3", ratio: "4 / 3" }] }))));
    } else if (section.image || section.layout === "text-image" || section.layout === "image-text" || section.layout === "full-image") {
      parts.push(h("div", { class: "subsection" },
        h("div", { class: "subsection__head" }, h("span", null, "Image")),
        imageField({
          owner: section, key: "image", ctx, field: at + ".image",
          required: section.layout === "full-image",
          onRemoveField: section.layout === "full-image" ? null : () => { delete section.image; ctx.changed(); render(); },
        })));
    }

    parts.push(linkEditor(section, at));
    if (kind === "section" && !section.image && section.layout === "text") {
      parts.push(h("div", { class: "optional-add", style: { marginTop: "0.75rem" } },
        btn("Add image", () => { section.image = { src: "", alt: "", caption: "" }; ctx.changed(); render(); }, { small: true, icon: "image" })));
    }
    return parts;
  }

  function linkEditor(section, at) {
    const wrap = h("div", { class: "subsection", dataset: { field: at + ".link" } });
    paint();
    return wrap;

    function paint() {
      if (!section.link) {
        wrap.replaceChildren(h("div", { class: "optional-add" },
          btn("Add “read more” link", async () => {
            const target = await linkDialog({ initial: "", insights: ctx.insights, selfId: ctx.id });
            if (!target) return;
            section.link = { href: target, label: "" };
            ctx.changed();
            paint();
          }, { small: true, icon: "link" })));
        return;
      }
      const label = textInput({ label: "Link text", obj: section.link, key: "label", ctx, placeholder: "Read more", field: at + ".link.label" });
      wrap.replaceChildren(
        h("div", { class: "subsection__head" }, h("span", null, "“Read more” link")),
        h("div", { class: "field" },
          h("label", { class: "field__label" }, "Goes to"),
          h("div", { class: "btn-row" },
            h("code", { style: { flex: "1", minWidth: "0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, describeTarget(section.link.href, ctx.insights)),
            btn("Change", async () => {
              const target = await linkDialog({ initial: section.link.href, insights: ctx.insights, selfId: ctx.id });
              if (!target) return;
              section.link.href = target;
              ctx.changed();
              paint();
            }, { small: true }),
            btn("", () => { delete section.link; ctx.changed(); paint(); }, { small: true, variant: "ghost", icon: "trash", title: "Remove link" }))),
        label);
    }
  }
}
