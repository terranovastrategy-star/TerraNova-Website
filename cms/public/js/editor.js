import { api } from "./api.js";
import { session } from "./app.js";
import {
  h, btn, icon, toast, modal, confirmDialog, menu, statusBadge, debounce, slugify,
  TYPE_LABEL, CATEGORY_LABEL, formatDate,
} from "./dom.js";
import { field, textInput, selectInput, checkbox, rangeInput, tagInput } from "./fields.js";
import { richText } from "./richtext.js";
import { imageField } from "./images.js";
import { blocksEditor } from "./blocks.js";
import { relatedEditor } from "./related.js";
import { openHistory } from "./history.js";
import { openGoLive } from "./deploy.js";

const SAVE_DELAY = 900;
const DESKTOP_WIDTH = 1280;
const MOBILE_WIDTH = 390;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function normalise(draft) {
  if (!Array.isArray(draft.sections)) draft.sections = [];
  if (!Array.isArray(draft.relatedIds)) draft.relatedIds = [];
  for (const key of ["countries", "regions", "topics"]) if (!Array.isArray(draft[key])) draft[key] = [];
  if (!draft.author || typeof draft.author !== "object") draft.author = { name: "", role: "" };
  if (!draft.heroImage || typeof draft.heroImage !== "object") draft.heroImage = draft.image ? Object.assign({}, draft.image) : { src: "", alt: "", caption: "" };
  if (!draft.meaning || typeof draft.meaning !== "object") draft.meaning = { title: "", text: "" };
  if (!draft.conclusion || typeof draft.conclusion !== "object") draft.conclusion = { text: "" };
  if (!draft.relatedService || typeof draft.relatedService !== "object") draft.relatedService = { id: "" };
  return draft;
}

function documentTitle(draft) {
  if (draft.metaTitle) return draft.metaTitle;
  const branded = (draft.title || "") + " — Terranova Strategy";
  return branded.length <= 60 ? branded : draft.title || "";
}

function plain(value) {
  return (Array.isArray(value) ? value.join(" ") : String(value || "")).replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
}

function estimateMinutes(draft) {
  const parts = [draft.intro, draft.meaning && draft.meaning.text, draft.conclusion && draft.conclusion.text];
  for (const section of draft.sections || []) parts.push(section.title, section.text, section.quote);
  const words = parts.map(plain).join(" ").split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.min(60, Math.round(words / 200) || 1));
}

function panel(title, hint, content, open = true) {
  return h("details", { class: "panel", open },
    h("summary", null, h("span", null, title), hint ? h("span", { class: "panel__hint" }, hint) : null),
    h("div", { class: "panel__body" }, content));
}

export async function renderEditor(app, id) {
  const [detail, list] = await Promise.all([api.get("/insights/" + id), api.get("/insights")]);
  const meta = session.meta;
  let record = detail.record;
  let status = detail.status;
  let revision = record.revision;
  let draft = normalise(JSON.parse(JSON.stringify(record.draft)));
  let changeSeq = 0;
  let savedSeq = 0;
  let saving = null;
  let saveTimer = null;
  let conflict = false;
  let closed = false;
  let slugAuto = !record.published && (!draft.slug || draft.slug === slugify(draft.title || ""));
  let watchers = new Set();
  let previewMode = "article";
  let device = "desktop";
  let pendingSelector = null;

  const ctx = {
    id,
    meta,
    insights: list.insights,
    changed() {
      if (closed) return;
      changeSeq += 1;
      watchers.forEach((fn) => fn());
      setSaveState("dirty");
      clearTimeout(saveTimer);
      saveTimer = setTimeout(save, SAVE_DELAY);
    },
    watch(fn) { watchers.add(fn); },
    scrollPreviewTo(selector) {
      editor.dataset.mode = "preview";
      syncMode();
      if (previewMode !== "article") { previewMode = "article"; syncPreviewToggles(); pendingSelector = selector; reloadPreview(); return; }
      if (!scrollFrameTo(selector)) toast("That part of the page is not shown yet.", { kind: "info" });
    },
  };

  // ---------- Top bar ----------
  const titleEl = h("h1");
  const badgeHost = h("span");
  const saveState = h("span", { class: "save-state" }, "All changes saved");
  const publishBtn = btn("Publish", publishFlow, { variant: "primary", icon: "rocket" });
  const fullPreview = h("a", { class: "btn", target: "_blank", rel: "noopener", title: "Open the full-page preview in a new tab" },
    icon("external"), h("span", { class: "btn-label" }, "Full preview"));
  const modeToggle = h("div", { class: "segmented editor__mode", role: "group", "aria-label": "View" },
    h("button", { type: "button", onClick: () => { editor.dataset.mode = "edit"; syncMode(); } }, "Edit"),
    h("button", { type: "button", onClick: () => { editor.dataset.mode = "preview"; syncMode(); } }, "Preview"));
  const moreBtn = btn("", () => openMore(), { icon: "more", title: "More actions" });
  const bar = h("header", { class: "editor__bar" },
    h("a", { class: "btn btn--ghost", href: "#/", title: "Back to all insights" }, icon("back"), h("span", { class: "btn-label" }, "Insights")),
    h("div", { class: "editor__title" }, titleEl, badgeHost, saveState),
    modeToggle,
    btn("History", () => openHistory({ id, beforeRestore: flush, onRestored: applyDetail }), { icon: "history", labelClass: "btn-label" }),
    fullPreview,
    publishBtn,
    moreBtn);

  // ---------- Form ----------
  const notice = h("div");
  const formInner = h("div", { class: "editor__form-inner" });
  const formPane = h("section", { class: "editor__form", "aria-label": "Edit insight" }, h("div", { class: "editor__form-inner" }, notice), formInner);

  // ---------- Preview ----------
  const frame = h("iframe", { class: "preview__frame", title: "Live preview" });
  const loading = h("div", { class: "preview__loading" }, "Updating preview…");
  const stage = h("div", { class: "preview__stage" }, loading, frame);
  const pageToggle = h("div", { class: "segmented", role: "group", "aria-label": "Preview page" },
    h("button", { type: "button", dataset: { v: "article" }, onClick: () => setPreviewMode("article") }, "Article"),
    h("button", { type: "button", dataset: { v: "listing" }, onClick: () => setPreviewMode("listing") }, "Insights page"));
  const deviceToggle = h("div", { class: "segmented", role: "group", "aria-label": "Device" },
    h("button", { type: "button", dataset: { v: "desktop" }, title: "Desktop", onClick: () => setDevice("desktop") }, icon("desktop")),
    h("button", { type: "button", dataset: { v: "mobile" }, title: "Mobile", onClick: () => setDevice("mobile") }, icon("mobile")));
  const previewPane = h("section", { class: "editor__preview", "aria-label": "Preview" },
    h("div", { class: "preview__bar" }, pageToggle, deviceToggle, h("span", { class: "spacer" }),
      h("span", { class: "field__hint", style: { margin: "0" } }, "Draft preview · not public"),
      btn("", () => reloadPreview(), { icon: "refresh", small: true, variant: "ghost", title: "Refresh preview" })),
    stage);

  const editor = h("div", { class: "editor", dataset: { mode: "edit" } }, bar, h("div", { class: "editor__body" }, formPane, previewPane));
  app.replaceChildren(editor);

  const observer = new ResizeObserver(() => layoutFrame());
  observer.observe(stage);
  const onBeforeUnload = (event) => {
    if (changeSeq !== savedSeq) { event.preventDefault(); event.returnValue = ""; }
  };
  window.addEventListener("beforeunload", onBeforeUnload);

  renderForm();
  updateChrome();
  syncMode();
  syncPreviewToggles();
  reloadPreview();

  return async function teardown() {
    try {
      await flush();
    } finally {
      closed = true;
      clearTimeout(saveTimer);
      observer.disconnect();
      window.removeEventListener("beforeunload", onBeforeUnload);
    }
  };

  // ---------- Rendering ----------

  function renderForm() {
    const scroll = formPane.scrollTop;
    watchers = new Set();
    const services = Object.values(meta.services || {});
    const slugField = textInput({
      label: "URL", obj: draft, key: "slug", ctx, field: "slug", className: "input--mono", spellcheck: false,
      onInput: (value) => { slugAuto = false; checkSlug(value); },
    });
    const slugHint = h("div", { class: "field__hint" });
    const slugInput = slugField.input;
    const prefix = h("div", { class: "input-prefix" }, h("span", { class: "input-prefix__text" }, "/insights/"), slugInput);
    slugField.append(prefix, slugHint);
    function checkSlug(value) {
      const v = String(value || "");
      const live = record.published ? record.published.slug : null;
      slugHint.classList.toggle("is-error", Boolean(v) && !SLUG.test(v));
      slugHint.textContent = !v ? "Created from the title until you edit it."
        : !SLUG.test(v) ? "Use lowercase letters, numbers and single hyphens only."
          : live && live !== v ? "Currently live at /insights/" + live + ". After publishing, the old address redirects here."
            : slugAuto ? "Created from the title until you edit it." : "";
    }
    checkSlug(draft.slug);

    const titleField = textInput({
      label: "Title", obj: draft, key: "title", ctx, field: "title", required: true, className: "input--title",
      placeholder: "What the insight is about, in one line",
      onInput: (value) => {
        if (slugAuto) { draft.slug = slugify(value); slugInput.value = draft.slug; checkSlug(draft.slug); }
        updateTitle();
      },
    });

    const minutes = h("input", {
      class: "input", type: "number", min: "1", max: "60", step: "1", value: String(draft.readingTime || ""),
      onInput: (event) => { draft.readingTime = event.target.value === "" ? "" : Number(event.target.value); ctx.changed(); },
    });

    const snippet = h("div", { class: "snippet" });
    const paintSnippet = () => {
      snippet.replaceChildren(
        h("div", { class: "snippet__url" }, (meta.siteOrigin || "https://terranovastrategy.com").replace(/^https?:\/\//, "") + " › insights › " + (draft.slug || "…")),
        h("div", { class: "snippet__title" }, documentTitle(draft) || "Untitled insight"),
        h("div", { class: "snippet__desc" }, draft.metaDescription || draft.excerpt || draft.deck || "Add a description so search engines show a useful summary."));
    };
    paintSnippet();
    ctx.watch(paintSnippet);

    const serviceNote = textInput({ label: "Note", obj: draft.relatedService, key: "note", ctx, multiline: true, rows: 3, field: "relatedService.note",
      hint: "Short explanation shown with the service link at the end of the article." });
    const showServiceNote = () => { serviceNote.style.display = draft.relatedService.id ? "" : "none"; };
    showServiceNote();

    formInner.replaceChildren(
      panel("Headline", null, [
        titleField,
        textInput({ label: "Deck (subtitle)", obj: draft, key: "deck", ctx, multiline: true, rows: 2, field: "deck",
          hint: "One or two sentences under the title. Also used for listings and social previews when there is no excerpt." }),
        textInput({ label: "Excerpt", obj: draft, key: "excerpt", ctx, multiline: true, rows: 3, field: "excerpt",
          hint: "Summary on the Insights page cards and the homepage." }),
      ]),
      panel("Hero image", "Top of the article and on cards", imageField({
        owner: draft, key: "heroImage", ctx, field: "heroImage", required: true,
        crops: [{ label: "Article and cards · 16:10", ratio: "16 / 10" }, { label: "Featured card · wide", ratio: "2.25 / 1" }],
      })),
      panel("Introduction", "Opening paragraphs", h("div", { dataset: { field: "intro" } },
        richText({ obj: draft, key: "intro", ctx, placeholder: "The opening paragraph or two, shown under the hero image." }))),
      panel("Article body", "Sections, images and key thoughts", blocksEditor({ draft, ctx })),
      panel("Closing", "“What this means”, conclusion and contact form", [
        h("div", { class: "section-label", style: { marginTop: "0" } }, "What this means (optional)"),
        textInput({ label: "Heading", obj: draft.meaning, key: "title", ctx, field: "meaning.title", placeholder: "e.g. What this changes for decision-makers" }),
        h("div", { class: "field", dataset: { field: "meaning.text" } }, h("label", { class: "field__label" }, "Text"),
          richText({ obj: draft.meaning, key: "text", ctx, placeholder: "The practical consequence for the reader." })),
        h("div", { class: "section-label" }, "Conclusion (optional)"),
        h("div", { class: "field", dataset: { field: "conclusion.text" } },
          richText({ obj: draft.conclusion, key: "text", ctx, placeholder: "The closing thought." })),
        checkbox({ label: "Show the contact form at the end of the article", obj: draft, key: "contactCta", ctx, field: "contactCta" }),
      ]),
      panel("Related service", "Link to one of the three services", [
        selectInput({ label: "Service", obj: draft.relatedService, key: "id", ctx, field: "relatedService",
          choices: [["", "None"]].concat(services.map((s) => [s.id, s.title])), onChange: showServiceNote }),
        serviceNote,
      ], Boolean(draft.relatedService.id)),
      panel("Related insights", "“Continue reading” at the end", relatedEditor({ draft, ctx })),
      panel("Listing and ranking", "Type, dates, tags and placement", [
        h("div", { class: "field-row" },
          selectInput({ label: "Type", obj: draft, key: "articleType", ctx, field: "articleType", choices: meta.types.map((t) => [t, TYPE_LABEL[t] || t]) }),
          selectInput({ label: "Category", obj: draft, key: "category", ctx, field: "category", choices: meta.categories.map((c) => [c, CATEGORY_LABEL[c] || c]) })),
        h("div", { class: "field-row" },
          textInput({ label: "Publication date", obj: draft, key: "date", ctx, type: "date", field: "date" }),
          textInput({ label: "Last updated", obj: draft, key: "updated", ctx, type: "date", field: "updated", hint: "Set automatically when you publish changes." }),
          field({ label: "Reading time (min)", field: "readingTime" }, h("div", { class: "btn-row", style: { flexWrap: "nowrap" } }, minutes,
            btn("Estimate", () => { draft.readingTime = estimateMinutes(draft); minutes.value = String(draft.readingTime); ctx.changed(); }, { small: true, title: "Estimate from the text (200 words per minute)" })))),
        tagInput({ label: "Regions", obj: draft, key: "regions", ctx, field: "regions", suggestions: meta.regions }),
        tagInput({ label: "Countries", obj: draft, key: "countries", ctx, field: "countries", placeholder: "Two-letter code, e.g. CH",
          transform: (v) => v.toUpperCase().slice(0, 2), hint: "Used for the country filter and ranking." }),
        tagInput({ label: "Topics", obj: draft, key: "topics", ctx, field: "topics", suggestions: meta.topics }),
        h("div", { class: "checks" },
          checkbox({ label: "Global relevance", hint: "Not tied to one country; ranks well everywhere.", obj: draft, key: "global", ctx, field: "global" }),
          checkbox({ label: "Featured", hint: "Eligible for the large featured slots.", obj: draft, key: "featured", ctx, field: "featured" }),
          checkbox({ label: "Pinned", hint: "Always first in listings and on the homepage. Use for one insight at a time.", obj: draft, key: "pinned", ctx, field: "pinned" }),
          checkbox({ label: "Lead on the Insights page", hint: "Shown as the large featured insight at the top of the Insights page.", obj: draft, key: "listingLead", ctx, field: "listingLead" })),
        h("div", { class: "field-row" },
          rangeInput({ label: "Editorial weight", obj: draft, key: "editorialRelevance", ctx, field: "editorialRelevance", hint: "How strongly to promote it." }),
          rangeInput({ label: "Global weight", obj: draft, key: "globalRelevance", ctx, field: "globalRelevance", hint: "Relevance outside its own region." })),
      ], false),
      panel("URL and search engines", "Address, SEO title and description", [
        slugField,
        textInput({ label: "SEO title", obj: draft, key: "metaTitle", ctx, field: "metaTitle", max: 60, fallback: () => documentTitle(draft),
          placeholder: documentTitle(Object.assign({}, draft, { metaTitle: "" })) || "Defaults to the title", hint: "Leave empty to use the title." }),
        textInput({ label: "SEO description", obj: draft, key: "metaDescription", ctx, multiline: true, rows: 3, field: "metaDescription", max: 160,
          fallback: () => draft.excerpt || draft.deck || "", placeholder: "Defaults to the excerpt", hint: "Leave empty to use the excerpt." }),
        field({ label: "Search result preview" }, snippet),
        h("div", { class: "field-row" },
          textInput({ label: "Author", obj: draft.author, key: "name", ctx, field: "author.name" }),
          textInput({ label: "Author role", obj: draft.author, key: "role", ctx, field: "author.role" })),
      ], false));
    formPane.scrollTop = scroll;
  }

  function updateTitle() {
    titleEl.textContent = draft.title || "Untitled insight";
    document.title = (draft.title || "Untitled insight") + " · Insights CMS";
  }

  function updateChrome() {
    updateTitle();
    badgeHost.replaceChildren(statusBadge(status));
    publishBtn.lastChild.textContent = status === "draft" ? "Publish" : status === "changed" ? "Publish changes" : "Published";
    publishBtn.disabled = status === "published" || conflict;
    fullPreview.href = previewUrl(true);
    if (conflict) {
      notice.replaceChildren(h("div", { class: "banner banner--error" }, icon("alert"),
        h("div", { style: { flex: "1" } }, h("strong", null, "This insight was changed in another window. "),
          "Your latest edits here could not be saved. Reload to continue with the newest version."),
        btn("Reload", reloadEditor, { small: true, variant: "dark" })));
    } else if (status === "changed") {
      notice.replaceChildren(h("div", { class: "banner" }, icon("info"),
        h("div", { style: { flex: "1" } }, "You have changes that are not published yet. The website still shows the version published on ",
          formatDate(record.publishedAt), "."),
        btn("Discard changes", discardFlow, { small: true })));
    } else if (status === "draft") {
      notice.replaceChildren(h("div", { class: "banner", style: { background: "var(--bg)", color: "var(--text-2)" } }, icon("info"),
        h("div", null, record.slugHistory && record.slugHistory.length && !record.published
          ? "This insight is unpublished. Its old address redirects to the Insights page until you publish it again."
          : "This is a draft. It is not on the website until you publish it.")));
    } else {
      notice.replaceChildren();
    }
  }

  function setSaveState(state, message) {
    saveState.classList.toggle("is-error", state === "error");
    saveState.textContent = state === "dirty" ? "Unsaved changes…"
      : state === "saving" ? "Saving…"
        : state === "error" ? "Not saved: " + message + " (retrying)"
          : "Saved " + new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }

  // ---------- Saving ----------

  async function save() {
    clearTimeout(saveTimer);
    saveTimer = null;
    if (conflict || closed) return;
    if (saving) { await saving; return; }
    if (changeSeq === savedSeq) return;
    const seq = changeSeq;
    setSaveState("saving");
    saving = (async () => {
      try {
        const result = await api.put("/insights/" + id, { draft, revision });
        record = result.record;
        revision = record.revision;
        status = result.status;
        savedSeq = seq;
        const index = ctx.insights.findIndex((item) => item.id === id);
        if (index >= 0) ctx.insights[index] = result.summary;
        setSaveState(changeSeq === savedSeq ? "saved" : "dirty");
        updateChrome();
        refreshPreviewSoon();
      } catch (err) {
        if (err.status === 409) {
          conflict = true;
          setSaveState("error", "changed elsewhere");
          saveState.textContent = "Not saved";
          updateChrome();
        } else if (err.status !== 401) {
          setSaveState("error", err.message);
          saveTimer = setTimeout(save, 4000);
        }
      }
    })();
    await saving;
    saving = null;
    if (!conflict && changeSeq !== savedSeq && !saveTimer) saveTimer = setTimeout(save, SAVE_DELAY);
  }

  async function flush() {
    clearTimeout(saveTimer);
    saveTimer = null;
    if (saving) await saving;
    if (changeSeq !== savedSeq) await save();
    if (saving) await saving;
    if (conflict) throw new Error("This insight was changed in another window. Reload it first.");
  }

  function applyDetail(result) {
    record = result.record;
    revision = record.revision;
    status = result.status;
    draft = normalise(JSON.parse(JSON.stringify(record.draft)));
    changeSeq = savedSeq = 0;
    slugAuto = !record.published && (!draft.slug || draft.slug === slugify(draft.title || ""));
    const index = ctx.insights.findIndex((item) => item.id === id);
    if (index >= 0 && result.summary) ctx.insights[index] = result.summary;
    renderForm();
    updateChrome();
    reloadPreview();
  }

  function reloadEditor() {
    changeSeq = savedSeq;
    conflict = false;
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  }

  // ---------- Preview ----------

  function previewUrl(full) {
    const base = previewMode === "listing" ? "/__preview-listing--" + id + ".html" : "/insights/__preview--" + id + ".html";
    return base + (full ? "?full=1" : "");
  }

  function scrollFrameTo(selector) {
    try {
      const target = frame.contentDocument.querySelector(selector);
      if (!target) return false;
      target.scrollIntoView({ behavior: "smooth", block: "start" });
      return true;
    } catch (err) {
      return false;
    }
  }

  function reloadPreview() {
    let scroll = 0;
    try { scroll = frame.contentWindow.scrollY || 0; } catch (err) { scroll = 0; }
    loading.classList.add("is-visible");
    frame.onload = () => {
      loading.classList.remove("is-visible");
      setTimeout(() => {
        try {
          if (pendingSelector) { scrollFrameTo(pendingSelector); pendingSelector = null; }
          else frame.contentWindow.scrollTo(0, scroll);
        } catch (err) { /* cross-document access can fail while navigating */ }
      }, 60);
    };
    frame.src = previewUrl(false) + "?t=" + Date.now();
  }

  const refreshPreviewSoon = debounce(reloadPreview, 250);

  function layoutFrame() {
    const width = stage.clientWidth;
    const height = stage.clientHeight;
    if (!width || !height) return;
    if (device === "mobile") {
      frame.style.width = MOBILE_WIDTH + "px";
      frame.style.height = Math.max(400, height - 32) + "px";
      frame.style.transform = "";
      return;
    }
    const scale = Math.min(1, width / DESKTOP_WIDTH);
    frame.style.width = (width >= DESKTOP_WIDTH ? width : DESKTOP_WIDTH) + "px";
    frame.style.height = height / scale + "px";
    frame.style.transform = scale < 1 ? "scale(" + scale + ")" : "";
  }

  function setPreviewMode(mode) {
    previewMode = mode;
    syncPreviewToggles();
    fullPreview.href = previewUrl(true);
    reloadPreview();
  }

  function setDevice(next) {
    device = next;
    syncPreviewToggles();
    layoutFrame();
  }

  function syncPreviewToggles() {
    pageToggle.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.v === previewMode)));
    deviceToggle.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.v === device)));
    stage.classList.toggle("is-mobile", device === "mobile");
  }

  function syncMode() {
    const [editBtn, previewBtn] = modeToggle.querySelectorAll("button");
    editBtn.setAttribute("aria-pressed", String(editor.dataset.mode === "edit"));
    previewBtn.setAttribute("aria-pressed", String(editor.dataset.mode === "preview"));
    requestAnimationFrame(layoutFrame);
  }

  // ---------- Validation and publishing ----------

  function goToField(path) {
    editor.dataset.mode = "edit";
    syncMode();
    const parts = path.split(".");
    let target = null;
    while (parts.length && !target) {
      target = formInner.querySelector('[data-field="' + parts.join(".") + '"]');
      parts.pop();
    }
    if (!target) return;
    for (let el = target; el && el !== formInner; el = el.parentElement) {
      if (el.tagName === "DETAILS") el.open = true;
      if (el.classList.contains("is-collapsed")) el.classList.remove("is-collapsed");
    }
    target.scrollIntoView({ behavior: "smooth", block: "center" });
    target.classList.remove("is-flagged");
    void target.offsetWidth;
    target.classList.add("is-flagged");
    setTimeout(() => target.classList.remove("is-flagged"), 2600);
    const input = target.querySelector("input, textarea, select, [contenteditable]");
    if (input) setTimeout(() => input.focus({ preventScroll: true }), 350);
  }

  function issueList(items, kind, close) {
    return h("ul", { class: "issues" }, items.map((item) => h("li", { class: "issue issue--" + kind },
      icon(kind === "error" ? "alert" : "info"), h("span", null, item.message),
      item.field ? btn("Show", () => { close(); goToField(item.field); }, { small: true }) : null)));
  }

  async function publishFlow() {
    try {
      await flush();
    } catch (err) {
      toast(err.message, { kind: "error" });
      return;
    }
    let result;
    try {
      result = await api.post("/insights/" + id + "/validate");
    } catch (err) {
      toast(err.message, { kind: "error" });
      return;
    }
    const live = record.published ? record.published.slug : null;
    const body = h("div");
    const confirmBtn = btn(status === "changed" ? "Publish changes" : "Publish", run, { variant: "primary", icon: "rocket", disabled: !result.ok });
    const m = modal({ title: result.ok ? "Ready to publish" : "A few things need fixing", size: "medium", body, actions: [btn("Cancel", () => m.close()), confirmBtn] });
    paint(result);

    function paint(res) {
      body.replaceChildren(
        res.errors.length ? [h("div", { class: "section-label", style: { marginTop: "0" } }, "Must fix before publishing"), issueList(res.errors, "error", m.close)] : null,
        res.warnings.length ? [h("div", { class: "section-label", style: res.errors.length ? null : { marginTop: "0" } }, "Worth checking"), issueList(res.warnings, "warning", m.close)] : null,
        res.ok ? h("p", null,
          live ? "This replaces the live version of " : "This publishes the insight at ",
          h("code", null, "/insights/" + draft.slug),
          " on the site files on this computer. Nothing reaches terranovastrategy.com until you click ", h("strong", null, "Go live"), ".") : null);
    }

    async function run() {
      confirmBtn.disabled = true;
      confirmBtn.lastChild.textContent = "Publishing…";
      try {
        const published = await api.post("/insights/" + id + "/publish", { revision });
        m.close();
        applyDetail(published);
        const done = modal({
          title: "Published",
          size: "medium",
          body: h("div", null,
            h("p", null, "“" + (draft.title || "Untitled") + "” is published on your local copy of the site."),
            h("p", null, "To put it on terranovastrategy.com, click ", h("strong", null, "Go live"), ". You can publish more insights first and send them together.")),
          actions: [
            h("a", { class: "btn", href: "/insights/" + draft.slug, target: "_blank", rel: "noopener" }, icon("external"), "View page"),
            btn("Later", () => done.close()),
            btn("Go live now", () => { done.close(); openGoLive(); }, { variant: "primary", icon: "rocket" }),
          ],
        });
      } catch (err) {
        if (err.status === 422 && err.details) {
          paint(err.details);
          confirmBtn.lastChild.textContent = "Publish";
        } else {
          body.append(h("div", { class: "banner banner--error" }, icon("alert"), err.message));
          confirmBtn.disabled = false;
          confirmBtn.lastChild.textContent = "Try again";
        }
      }
    }
  }

  async function discardFlow() {
    const ok = await confirmDialog({
      title: "Discard unpublished changes?",
      message: "The draft goes back to the version that is live now. The discarded draft is kept in the version history.",
      confirmLabel: "Discard changes",
      danger: true,
    });
    if (!ok) return;
    try {
      await flush();
      applyDetail(await api.post("/insights/" + id + "/discard", { revision }));
      toast("Changes discarded.", { kind: "ok" });
    } catch (err) {
      toast(err.message, { kind: "error" });
    }
  }

  function openMore() {
    const live = record.published ? record.published.slug : null;
    const origin = meta.siteOrigin || "https://terranovastrategy.com";
    const open = (url) => () => window.open(url, "_blank", "noopener");
    menu(moreBtn, [
      { label: "Duplicate", icon: "copy", run: duplicate },
      live ? { label: "Open published page (this computer)", icon: "external", run: open("/insights/" + live) } : null,
      live ? { label: "Open on terranovastrategy.com", icon: "globe", run: open(origin + "/insights/" + live) } : null,
      status === "changed" ? { label: "Discard unpublished changes", icon: "undo", run: discardFlow } : null,
      live ? { label: "Unpublish", icon: "close", run: unpublishFlow } : null,
      "-",
      { label: "Delete", icon: "trash", danger: true, run: deleteFlow },
    ]);
  }

  async function duplicate() {
    try {
      await flush();
      const copy = await api.post("/insights/" + id + "/duplicate");
      toast("Duplicated. You are now editing the copy.", { kind: "ok" });
      location.hash = "#/edit/" + copy.record.id;
    } catch (err) {
      toast(err.message, { kind: "error" });
    }
  }

  async function unpublishFlow() {
    const ok = await confirmDialog({
      title: "Unpublish this insight?",
      message: "It disappears from the Insights page, the homepage and the sitemap, and its address redirects to the Insights page. The content stays here as a draft. The website changes after Go live.",
      confirmLabel: "Unpublish",
      danger: true,
    });
    if (!ok) return;
    try {
      await flush();
      applyDetail(await api.post("/insights/" + id + "/unpublish"));
      toast("Unpublished locally. Use Go live to update the website.", { kind: "ok" });
    } catch (err) {
      toast(err.message, { kind: "error" });
    }
  }

  async function deleteFlow() {
    const ok = await confirmDialog({
      title: "Delete “" + (draft.title || "Untitled insight") + "”?",
      message: record.published
        ? "It is unpublished first (its address redirects to the Insights page), then moved to the CMS trash folder. The website changes after Go live."
        : "The draft is moved to the CMS trash folder.",
      confirmLabel: "Delete",
      danger: true,
    });
    if (!ok) return;
    try {
      changeSeq = savedSeq;
      closed = true;
      await api.del("/insights/" + id);
      toast("Insight deleted.", { kind: "ok" });
      location.hash = "#/";
    } catch (err) {
      closed = false;
      toast(err.message, { kind: "error" });
    }
  }
}
