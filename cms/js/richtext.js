import { h, btn, toast } from "./dom.js";
import { linkDialog, describeTarget } from "./links.js";

const LINK = /\[([^\]]+)\]\(([^)\s]+)\)/g;

function paragraphs(value) {
  if (!value) return [];
  return (Array.isArray(value) ? value : [value]).map(String);
}

function renderParagraph(text) {
  const p = document.createElement("p");
  let last = 0;
  let match;
  LINK.lastIndex = 0;
  while ((match = LINK.exec(text))) {
    if (match.index > last) p.append(text.slice(last, match.index));
    const a = document.createElement("a");
    a.setAttribute("href", match[2]);
    a.textContent = match[1];
    p.append(a);
    last = match.index + match[0].length;
  }
  if (last < text.length) p.append(text.slice(last));
  if (!p.childNodes.length) p.append(document.createElement("br"));
  return p;
}

function inlineText(node) {
  let out = "";
  for (const child of node.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) out += child.nodeValue;
    else if (child.nodeName === "A") {
      const label = child.textContent.replace(/[[\]]/g, "").trim();
      const href = child.getAttribute("href") || "";
      out += label && href ? "[" + label + "](" + href + ")" : child.textContent;
    } else if (child.nodeName === "BR") out += " ";
    else if (child.nodeType === Node.ELEMENT_NODE) out += inlineText(child);
  }
  return out.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

/** Reads the editable area back into paragraph strings. */
function serialize(area) {
  const result = [];
  let loose = null;
  for (const node of area.childNodes) {
    const block = node.nodeType === Node.ELEMENT_NODE && /^(P|DIV|H\d|LI|BLOCKQUOTE)$/.test(node.nodeName);
    if (block) {
      if (loose) { result.push(inlineText(loose)); loose = null; }
      if (node.querySelector("p, div")) node.childNodes.forEach((c) => result.push(inlineText(c.nodeType === 1 ? c : wrap(c))));
      else result.push(inlineText(node));
    } else {
      loose = loose || document.createElement("p");
      loose.append(node.cloneNode(true));
    }
  }
  if (loose) result.push(inlineText(loose));
  return result.filter(Boolean);
}

function wrap(node) {
  const p = document.createElement("p");
  p.append(node.cloneNode(true));
  return p;
}

/**
 * Paragraph editor with links only (the site's text format supports nothing else).
 * Stores a single string for one paragraph, an array for several.
 */
export function richText({ obj, key, ctx, placeholder, single, compact }) {
  const area = h("div", {
    class: "rt__area",
    contenteditable: "true",
    role: "textbox",
    "aria-multiline": single ? "false" : "true",
    "data-placeholder": placeholder || "Write here…",
    spellcheck: "true",
  });
  const values = paragraphs(obj[key]);
  (values.length ? values : [""]).forEach((text) => area.append(renderParagraph(text)));
  decorate();
  updateEmpty();

  const linkBtn = btn("Link", () => editLink(), { icon: "link", small: true, title: "Add or edit a link (Ctrl+K)" });
  const unlinkBtn = btn("Remove link", () => removeLink(), { icon: "unlink", small: true, disabled: true });
  const bar = h("div", { class: "rt__bar" }, linkBtn, unlinkBtn,
    h("span", { class: "rt__bar-hint" }, single ? "Single paragraph" : "Enter starts a new paragraph"));

  area.addEventListener("focus", () => document.execCommand("defaultParagraphSeparator", false, "p"));
  area.addEventListener("input", () => { updateEmpty(); emit(); });
  area.addEventListener("keydown", (event) => {
    const mod = event.ctrlKey || event.metaKey;
    if (mod && /^[biu]$/i.test(event.key)) event.preventDefault();
    if (mod && event.key.toLowerCase() === "k") { event.preventDefault(); editLink(); }
    if (single && event.key === "Enter") event.preventDefault();
  });
  area.addEventListener("paste", (event) => {
    event.preventDefault();
    const text = (event.clipboardData.getData("text/plain") || "").replace(/\r\n/g, "\n");
    const lines = single ? [text.replace(/\s*\n\s*/g, " ")] : text.split(/\n\s*\n|\n/).map((l) => l.trim()).filter(Boolean);
    lines.forEach((line, index) => {
      if (index) document.execCommand("insertParagraph");
      document.execCommand("insertText", false, line);
    });
  });
  area.addEventListener("drop", (event) => event.preventDefault());
  area.addEventListener("click", (event) => { if (event.target.closest("a")) event.preventDefault(); });
  document.addEventListener("selectionchange", onSelection);

  function onSelection() {
    if (!document.contains(area)) {
      document.removeEventListener("selectionchange", onSelection);
      return;
    }
    unlinkBtn.disabled = !currentLink();
  }

  function currentLink() {
    const sel = window.getSelection();
    if (!sel.rangeCount) return null;
    const node = sel.anchorNode;
    if (!node || !area.contains(node)) return null;
    const el = node.nodeType === 1 ? node : node.parentElement;
    const link = el && el.closest("a");
    return link && area.contains(link) ? link : null;
  }

  async function editLink() {
    const sel = window.getSelection();
    const existing = currentLink();
    const range = sel.rangeCount && area.contains(sel.anchorNode) ? sel.getRangeAt(0).cloneRange() : null;
    if (!existing && (!range || range.collapsed)) {
      toast("Select the words you want to turn into a link first.");
      return;
    }
    const target = await linkDialog({
      initial: existing ? existing.getAttribute("href") : "",
      insights: ctx.insights,
      selfId: ctx.id,
      allowRemove: true,
    });
    if (target === null) return;
    area.focus();
    if (existing) {
      if (target === "") existing.replaceWith(...existing.childNodes);
      else existing.setAttribute("href", target);
    } else if (target) {
      sel.removeAllRanges();
      sel.addRange(range);
      const a = document.createElement("a");
      a.setAttribute("href", target);
      try {
        a.append(range.extractContents());
        a.querySelectorAll("a").forEach((inner) => inner.replaceWith(...inner.childNodes));
        range.insertNode(a);
      } catch (err) {
        toast("Links cannot span several paragraphs.", { kind: "error" });
        return;
      }
    }
    decorate();
    emit();
  }

  function removeLink() {
    const link = currentLink();
    if (!link) return;
    link.replaceWith(...link.childNodes);
    emit();
  }

  function decorate() {
    area.querySelectorAll("a").forEach((a) => { a.title = describeTarget(a.getAttribute("href"), ctx.insights); });
  }

  function updateEmpty() {
    area.classList.toggle("is-empty", !area.textContent.trim() && !area.querySelector("img"));
  }

  function emit() {
    const list = serialize(area);
    obj[key] = single || list.length <= 1 ? (list[0] || "") : list;
    ctx.changed();
  }

  return h("div", { class: "rt" + (compact ? " rt--compact" : "") }, bar, area);
}
