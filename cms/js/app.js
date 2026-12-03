import { api } from "./api.js";
import { h, btn, icon, toast } from "./dom.js";
import { ipadBoot, ipadDisconnect, markIpad, registerIpadWorker, shouldUseIpad } from "./ipad.js";
import { renderDashboard } from "./dashboard.js";
import { renderEditor } from "./editor.js";
import { renderMediaPage } from "./images.js";
import { openGoLive } from "./deploy.js";

const app = document.getElementById("app");
export const session = { meta: null };
let teardown = null;
let routing = false;

async function boot() {
  if (shouldUseIpad()) {
    session.ipad = true;
    await registerIpadWorker();
    const ready = await ipadBoot(app);
    if (!ready) return;
    session.meta = await api.get("/meta");
    route();
    return;
  }
  await markIpad(false);
  let state;
  try {
    state = await api.get("/session");
  } catch (err) {
    app.replaceChildren(h("div", { class: "page" }, h("div", { class: "banner banner--error" }, icon("alert"), err.message)));
    return;
  }
  if (!state.authenticated) return renderAuth(state.setupRequired);
  session.meta = await api.get("/meta");
  route();
}

function renderAuth(setup) {
  const input = h("input", { class: "input", type: "password", autocomplete: setup ? "new-password" : "current-password", required: true, autofocus: true, minlength: setup ? 8 : null });
  const confirm = setup ? h("input", { class: "input", type: "password", autocomplete: "new-password", required: true }) : null;
  const error = h("p", { class: "auth__error", role: "alert" });
  const submit = h("button", { type: "submit", class: "btn btn--primary btn--block" }, setup ? "Set passphrase and continue" : "Log in");
  const form = h("form", {
    onSubmit: async (event) => {
      event.preventDefault();
      error.textContent = "";
      if (setup && input.value !== confirm.value) {
        error.textContent = "The two passphrases do not match.";
        return;
      }
      submit.disabled = true;
      try {
        await api.post(setup ? "/setup" : "/login", { passphrase: input.value });
        boot();
      } catch (err) {
        error.textContent = err.message;
        submit.disabled = false;
        input.select();
      }
    },
  },
  h("div", { class: "field" }, h("label", { class: "field__label" }, setup ? "Choose a passphrase (at least 8 characters)" : "Passphrase"), input),
  setup ? h("div", { class: "field" }, h("label", { class: "field__label" }, "Repeat the passphrase"), confirm) : null,
  submit, error);

  app.replaceChildren(h("div", { class: "auth" }, h("div", { class: "auth__card" },
    h("img", { src: "/assets/brand/terranova-logo.webp?v=4", alt: "Terranova Strategy" }),
    h("h1", null, setup ? "Set up the Insights CMS" : "Insights CMS"),
    h("p", null, setup
      ? "This passphrase protects the editor on this computer. It is stored only as a secure hash in cms-data/auth.json."
      : "Log in to manage, preview and publish insights."),
    form)));
  input.focus();
}

/** Top navigation shared by the dashboard and media pages. */
export function shell(active) {
  const goLive = btn("Go live", () => openGoLive(refreshPending), { icon: "rocket", class: "btn--golive", small: true });
  const nav = h("header", { class: "topnav" },
    h("a", { class: "topnav__brand", href: "#/" },
      h("img", { src: "/assets/brand/terranova-logo-light.webp?v=4", alt: "Terranova Strategy" }),
      h("span", null, "Insights CMS")),
    h("nav", { class: "topnav__links" },
      h("a", { href: "#/", class: active === "insights" ? "is-active" : "" }, "Insights"),
      h("a", { href: "#/media", class: active === "media" ? "is-active" : "" }, "Media library")),
    h("div", { class: "topnav__spacer" }),
    h("a", { class: "btn btn--small", href: session.ipad ? "https://terranovastrategy.com/insights" : "/insights", target: "_blank", rel: "noopener" }, icon("globe"), session.ipad ? "Website" : "Local site"),
    goLive,
    btn("", logout, { icon: "logout", small: true, title: "Log out" }));
  const main = h("main", { class: "page" });
  app.replaceChildren(nav, main);
  refreshPending();
  return main;

  async function refreshPending() {
    try {
      const status = await api.get("/deploy");
      const count = status.publishable.length + (status.publishable.length ? 0 : status.unpushed.length);
      goLive.querySelector(".count-badge")?.remove();
      if (count) goLive.append(h("span", { class: "count-badge", title: "Changes waiting to go live" }, String(count)));
    } catch (err) {
      // Status is a convenience; ignore failures here.
    }
  }
}

async function logout() {
  if (session.ipad) {
    await ipadDisconnect();
    location.reload();
    return;
  }
  await api.post("/logout").catch(() => {});
  location.hash = "";
  boot();
}

let routeAgain = false;

async function route() {
  if (routing) {
    routeAgain = true;
    return;
  }
  routing = true;
  try {
    if (teardown) {
      const done = teardown;
      teardown = null;
      await done().catch((err) => toast(err.message, { kind: "error" }));
    }
    const [, page, id] = (location.hash.replace(/^#/, "") || "/").split("/");
    if (page === "edit" && id) teardown = await renderEditor(app, id);
    else if (page === "media") await renderMediaPage(shell("media"));
    else await renderDashboard(shell("insights"));
  } catch (err) {
    if (err.status === 401) return;
    console.error(err);
    app.replaceChildren(h("div", { class: "page" },
      h("div", { class: "banner banner--error" }, icon("alert"), h("div", null, err.message || String(err))),
      h("a", { class: "btn", href: "#/" }, "Back to insights")));
  } finally {
    routing = false;
    if (routeAgain) {
      routeAgain = false;
      route();
    }
  }
}

window.addEventListener("hashchange", route);
window.addEventListener("cms:logged-out", () => {
  toast("Your session ended. Please log in again.", { kind: "error" });
  boot();
});

boot();
