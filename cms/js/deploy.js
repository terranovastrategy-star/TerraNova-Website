import { api } from "./api.js";
import { h, fill, btn, icon, modal, toast } from "./dom.js";

/** "Go live": review the files publishing changed, then commit and push to GitHub (Cloudflare deploys). */
export async function openGoLive(onDone) {
  const body = h("div", null, h("p", null, "Checking what has changed…"));
  const message = h("input", { class: "input", value: "Publish insights from the CMS." });
  const goBtn = btn("Commit and push", run, { variant: "primary", icon: "rocket", disabled: true });
  const m = modal({ title: "Go live on terranovastrategy.com", size: "medium", body, actions: [btn("Close", () => m.close()), goBtn] });
  let status = null;

  try {
    status = await api.get("/deploy");
  } catch (err) {
    body.replaceChildren(h("div", { class: "banner banner--error" }, icon("alert"), err.message));
    return;
  }
  render();

  function fileList(files) {
    return h("ul", { class: "file-list" }, files.map((file) => h("li", null,
      h("span", { class: "chg chg--" + file.change }, file.change), h("code", { title: file.path }, file.path))));
  }

  function render() {
    const nothing = !status.publishable.length && !status.unpushed.length;
    goBtn.disabled = nothing || !status.upstream;
    goBtn.lastChild.textContent = status.ipad ? "Publish the website" : status.publishable.length ? "Commit and push" : "Push";
    fill(body,
      !status.upstream ? h("div", { class: "banner banner--error" }, icon("alert"), "This branch (" + status.branch + ") has no GitHub upstream to push to.") : null,
      nothing ? h("div", { class: "banner" }, icon("info"), "Everything is already live. Publish an insight first, then come back here.") : null,
      status.publishable.length ? [
        status.ipad
          ? h("p", null, "This sends the published insights from this iPad to the private GitHub repository. GitHub rebuilds the pages and Cloudflare updates terranovastrategy.com. The office computer is not involved.")
          : h("p", null, "Publishing changed these files on this computer. Going live commits exactly these files and pushes them to ",
            h("strong", null, status.upstream || "GitHub"), "; Cloudflare then updates the website within a minute or two."),
        fileList(status.publishable),
        h("div", { class: "field", style: { marginTop: "1rem" } }, h("label", { class: "field__label" }, "Description of this update"), message),
      ] : null,
      status.unpushed.length ? [
        h("div", { class: "section-label" }, "Commits not yet on GitHub (they will be pushed too)"),
        h("ul", { class: "file-list" }, status.unpushed.map((line) => h("li", null, h("code", null, line)))),
      ] : null,
      status.other.length ? [
        h("div", { class: "section-label" }, "Other changed files (not included)"),
        h("p", { class: "field__hint" }, "These were changed outside the CMS and are left alone."),
        fileList(status.other),
      ] : null);
  }

  async function run() {
    goBtn.disabled = true;
    goBtn.lastChild.textContent = "Working…";
    try {
      const result = await api.post("/deploy", { message: message.value, files: status.publishable.map((f) => f.path) });
      body.replaceChildren(
        h("div", { class: "banner", style: { background: "var(--ok-soft)", color: "var(--ok)" } }, icon("check"),
          result.pushed ? "Pushed to GitHub. Cloudflare will publish the update to terranovastrategy.com shortly." : "Done."),
        h("pre", { class: "output" }, result.output.join("\n\n")));
      goBtn.remove();
      toast("Changes sent to GitHub.", { kind: "ok" });
      if (onDone) onDone();
    } catch (err) {
      body.append(h("div", { class: "banner banner--error", style: { marginTop: "1rem" } }, icon("alert"), err.message));
      if (onDone) onDone();
      try {
        status = await api.get("/deploy");
        render();
        body.append(h("div", { class: "banner banner--error", style: { marginTop: "1rem" } }, icon("alert"), err.message));
      } catch (e) {
        // Keep the error visible.
      }
      goBtn.disabled = false;
    }
  }
}
