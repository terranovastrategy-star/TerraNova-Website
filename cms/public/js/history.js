import { api } from "./api.js";
import { h, btn, icon, toast, confirmDialog, formatDateTime, relativeTime } from "./dom.js";

const KIND_LABEL = {
  import: "Imported from the old catalog",
  publish: "Published",
  unpublish: "Unpublished",
  autosave: "Automatic checkpoint",
  manual: "Saved version",
  restore: "Before a restore",
  discarded: "Before discarding changes",
  created: "Created",
};

/** Version history drawer. Restoring always loads into the draft, never straight to the live site. */
export function openHistory({ id, beforeRestore, onRestored }) {
  const list = h("ul", { class: "versions" });
  const note = h("input", { class: "input", placeholder: "Optional note, e.g. “Before restructuring”" });
  const drawer = h("aside", { class: "drawer", role: "dialog", "aria-label": "Version history" },
    h("div", { class: "modal__head" }, h("h2", null, "Version history"), btn("", close, { icon: "close", variant: "ghost", title: "Close" })),
    h("div", { class: "modal__body" },
      h("p", { class: "field__hint", style: { marginTop: "0" } },
        "A version is kept every time you publish, every 20 minutes while editing, and whenever you save one here. Restoring a version replaces the current draft (which is kept as a version first). The live site only changes when you publish."),
      h("div", { class: "field" }, h("label", { class: "field__label" }, "Save the current draft as a version"),
        h("div", { class: "btn-row" }, note, btn("Save version", save, { icon: "save", variant: "dark" }))),
      h("div", { class: "section-label" }, "Earlier versions"),
      list));
  const overlay = h("div", { class: "overlay drawer-overlay" }, drawer);
  overlay.addEventListener("mousedown", (event) => { if (event.target === overlay) close(); });
  const onKey = (event) => { if (event.key === "Escape") close(); };
  document.addEventListener("keydown", onKey);
  document.body.append(overlay);
  load();

  function close() {
    document.removeEventListener("keydown", onKey);
    overlay.remove();
  }

  async function load() {
    list.replaceChildren(h("li", { class: "empty" }, "Loading…"));
    try {
      const { versions } = await api.get("/insights/" + id + "/versions");
      if (!versions.length) {
        list.replaceChildren(h("li", { class: "empty" }, "No versions yet."));
        return;
      }
      list.replaceChildren(...versions.map((version) => h("li", { class: "version" },
        h("span", { class: "version__dot version__dot--" + version.kind }),
        h("div", { class: "version__text" },
          h("div", { class: "version__kind" }, KIND_LABEL[version.kind] || version.kind),
          h("div", { class: "version__meta", title: formatDateTime(version.createdAt) }, formatDateTime(version.createdAt) + " · " + relativeTime(version.createdAt)),
          version.note && version.note !== KIND_LABEL[version.kind] ? h("div", { class: "version__title" }, version.note) : null,
          h("div", { class: "version__title" }, version.title || "Untitled"),
          h("div", { class: "version__actions" },
            h("a", { class: "btn btn--small", href: "/insights/__preview--" + id + ".html?full=1&version=" + encodeURIComponent(version.id), target: "_blank", rel: "noopener" }, icon("eye"), "Preview"),
            btn("Restore to draft", () => restore(version), { small: true, icon: "undo" }))))));
    } catch (err) {
      list.replaceChildren(h("li", { class: "banner banner--error" }, err.message));
    }
  }

  async function save() {
    try {
      await beforeRestore();
      await api.post("/insights/" + id + "/versions", { note: note.value });
      note.value = "";
      toast("Version saved.", { kind: "ok" });
      load();
    } catch (err) {
      toast(err.message, { kind: "error" });
    }
  }

  async function restore(version) {
    const ok = await confirmDialog({
      title: "Restore this version?",
      message: "The draft will be replaced by the version from " + formatDateTime(version.createdAt) + ". Your current draft is kept in the history, and the live site does not change until you publish.",
      confirmLabel: "Restore to draft",
    });
    if (!ok) return;
    try {
      await beforeRestore();
      const detail = await api.post("/insights/" + id + "/versions/" + encodeURIComponent(version.id) + "/restore");
      close();
      onRestored(detail);
      toast("Version restored into the draft. Publish when ready.", { kind: "ok" });
    } catch (err) {
      toast(err.message, { kind: "error" });
    }
  }
}
