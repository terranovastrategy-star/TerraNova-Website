const ICONS = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  grip: '<circle cx="9" cy="6" r="1.2"/><circle cx="15" cy="6" r="1.2"/><circle cx="9" cy="12" r="1.2"/><circle cx="15" cy="12" r="1.2"/><circle cx="9" cy="18" r="1.2"/><circle cx="15" cy="18" r="1.2"/>',
  up: '<path d="m6 15 6-6 6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5L5 20"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1"/><path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1"/>',
  unlink: '<path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1M4 4l16 16"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  check: '<path d="m5 12 5 5 9-10"/>',
  more: '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>',
  upload: '<path d="M12 16V4M7 9l5-5 5 5M4 20h16"/>',
  back: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/>',
  desktop: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  mobile: '<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M11 18h2"/>',
  alert: '<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 2 18a2 2 0 0 0 1.7 3h16.6a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  rocket: '<path d="M5 15c-1.5 1.5-2 5-2 5s3.5-.5 5-2M14 4c3-1 6-1 6-1s0 3-1 6l-6 6-5-5 6-6ZM9 10H5l-2 2 4 1M14 15v4l-2 2-1-4"/>',
  swap: '<path d="M7 4 3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7"/>',
  logout: '<path d="M15 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4M10 17l5-5-5-5M15 12H3"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
  save: '<path d="M5 3h11l3 3v13a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V3Z"/><path d="M8 3v5h7M8 21v-7h8v7"/>',
};

export function icon(name) {
  const span = document.createElement("span");
  span.style.display = "contents";
  span.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICONS[name] || "") + "</svg>";
  return span.firstChild;
}

/** Tiny element builder: h("div", { class: "x", onClick }, child, ...) */
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === "class") el.className = value;
    else if (key === "dataset") Object.assign(el.dataset, value);
    else if (key === "style" && typeof value === "object") Object.assign(el.style, value);
    else if (key.startsWith("on") && typeof value === "function") el.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key === "value" || key === "checked" || key === "selected" || key === "disabled" || key === "hidden") el[key] = value;
    else el.setAttribute(key, value === true ? "" : value);
  }
  append(el, children);
  return el;
}

/** Like el.replaceChildren(), but skips null/false and flattens arrays the way h() does. */
export function fill(el, ...children) {
  el.replaceChildren();
  append(el, children);
  return el;
}

function append(el, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (Array.isArray(child)) append(el, child);
    else el.append(child instanceof Node ? child : String(child));
  }
}

export function btn(label, onClick, options) {
  const opts = options || {};
  const classes = ["btn"];
  if (opts.variant) classes.push("btn--" + opts.variant);
  if (opts.small) classes.push("btn--small");
  if (!label) classes.push("btn--icon");
  return h("button", {
    type: "button",
    class: classes.join(" ") + (opts.class ? " " + opts.class : ""),
    title: opts.title || null,
    "aria-label": opts.title || null,
    disabled: opts.disabled,
    onClick,
  }, opts.icon ? icon(opts.icon) : null, label ? (opts.labelClass ? h("span", { class: opts.labelClass }, label) : label) : null);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function formatDate(iso) {
  if (!iso) return "—";
  const d = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(iso + "T12:00:00") : new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.getDate() + " " + MONTHS[d.getMonth()] + " " + d.getFullYear();
}

export function formatDateTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  return formatDate(iso) + ", " + String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
}

export function relativeTime(iso) {
  if (!iso) return "—";
  const seconds = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (seconds < 45) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return minutes + " min ago";
  const hours = Math.round(minutes / 60);
  if (hours < 24) return hours + (hours === 1 ? " hour ago" : " hours ago");
  const days = Math.round(hours / 24);
  if (days < 7) return days + (days === 1 ? " day ago" : " days ago");
  return formatDate(iso);
}

export const STATUS_LABEL = { published: "Published", draft: "Draft", changed: "Unpublished changes" };

export function statusBadge(status) {
  return h("span", { class: "badge badge--" + status }, STATUS_LABEL[status] || status);
}

export const TYPE_LABEL = { insight: "Insight", case: "Case", perspective: "Perspective", study: "Study" };
export const CATEGORY_LABEL = {
  "natural-hazards": "Natural Hazards",
  "territorial-risk": "Territorial Risk",
  geopolitics: "Geopolitics",
  infrastructure: "Infrastructure",
  resilience: "Resilience",
  recovery: "Recovery",
};

export function assetUrl(src) {
  if (!src) return "";
  if (/^(https?:|data:|blob:)/.test(src)) return src;
  return "/" + String(src).replace(/^\/+/, "").replace(/ /g, "%20");
}

export function toast(message, options) {
  const opts = options || {};
  const host = document.getElementById("toasts");
  const el = h("div", { class: "toast" + (opts.kind ? " toast--" + opts.kind : ""), role: "status" }, h("span", null, message));
  if (opts.action) el.append(btn(opts.action.label, () => { opts.action.run(); el.remove(); }, { small: true }));
  host.append(el);
  setTimeout(() => el.remove(), opts.duration || (opts.action ? 8000 : 4000));
}

/** Modal dialog. Returns { el, body, close }. */
export function modal(options) {
  const opts = options || {};
  const previous = document.activeElement;
  const body = h("div", { class: "modal__body" }, opts.body || null);
  const foot = opts.actions ? h("div", { class: "modal__foot" }, opts.actions) : null;
  const dialog = h("div", { class: "modal" + (opts.size ? " modal--" + opts.size : ""), role: "dialog", "aria-modal": "true", "aria-label": opts.title },
    h("div", { class: "modal__head" }, h("h2", null, opts.title), btn("", () => close(), { icon: "close", variant: "ghost", title: "Close" })),
    body, foot);
  const overlay = h("div", { class: "overlay" }, dialog);
  overlay.addEventListener("mousedown", (event) => { if (event.target === overlay && opts.dismissable !== false) close(); });
  const onKey = (event) => { if (event.key === "Escape" && opts.dismissable !== false) close(); };
  document.addEventListener("keydown", onKey);
  document.body.append(overlay);
  const focusable = dialog.querySelector("[autofocus], input, textarea, select, .modal__foot .btn--primary");
  (focusable || dialog.querySelector("button")).focus();
  let closed = false;
  function close(result) {
    if (closed) return;
    closed = true;
    document.removeEventListener("keydown", onKey);
    overlay.remove();
    if (previous && previous.focus) previous.focus();
    if (opts.onClose) opts.onClose(result);
  }
  return { el: dialog, body, foot, close };
}

export function confirmDialog(options) {
  return new Promise((resolve) => {
    let answer = false;
    const m = modal({
      title: options.title,
      body: typeof options.message === "string" ? h("p", null, options.message) : options.message,
      actions: [
        btn("Cancel", () => m.close()),
        btn(options.confirmLabel || "Confirm", () => { answer = true; m.close(); }, { variant: options.danger ? "danger-solid" : "primary" }),
      ],
      onClose: () => resolve(answer),
    });
  });
}

export function menu(anchor, items) {
  document.querySelectorAll(".menu").forEach((el) => el.remove());
  const el = h("div", { class: "menu", role: "menu" }, items.filter(Boolean).map((item) =>
    item === "-" ? h("hr") : h("button", {
      type: "button",
      role: "menuitem",
      class: item.danger ? "is-danger" : "",
      onClick: () => { close(); item.run(); },
    }, item.icon ? icon(item.icon) : null, item.label)));
  document.body.append(el);
  const rect = anchor.getBoundingClientRect();
  const width = el.offsetWidth;
  el.style.top = rect.bottom + 6 + "px";
  el.style.left = Math.max(8, Math.min(window.innerWidth - width - 8, rect.right - width)) + "px";
  const onDown = (event) => { if (!el.contains(event.target) && event.target !== anchor) close(); };
  const onKey = (event) => { if (event.key === "Escape") close(); };
  setTimeout(() => document.addEventListener("mousedown", onDown));
  document.addEventListener("keydown", onKey);
  function close() {
    el.remove();
    document.removeEventListener("mousedown", onDown);
    document.removeEventListener("keydown", onKey);
  }
}

/**
 * Drag-to-reorder for the children of `list` matching `itemSelector`.
 * Dragging starts only from `handleSelector`. Calls onMove(from, to).
 */
export function makeSortable(list, itemSelector, handleSelector, onMove) {
  let dragIndex = -1;
  const items = () => Array.from(list.children).filter((el) => el.matches(itemSelector));
  list.addEventListener("pointerdown", (event) => {
    const handle = event.target.closest(handleSelector);
    const item = handle && handle.closest(itemSelector);
    if (item && list.contains(item)) item.draggable = true;
  });
  list.addEventListener("dragstart", (event) => {
    const item = event.target.closest && event.target.closest(itemSelector);
    if (!item || !item.draggable) return;
    dragIndex = items().indexOf(item);
    item.classList.add("is-dragging");
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", String(dragIndex));
  });
  list.addEventListener("dragover", (event) => {
    if (dragIndex < 0) return;
    const item = event.target.closest(itemSelector);
    if (!item || !list.contains(item)) return;
    event.preventDefault();
    const rect = item.getBoundingClientRect();
    const after = event.clientY > rect.top + rect.height / 2;
    items().forEach((el) => el.classList.remove("is-drop-before", "is-drop-after"));
    item.classList.add(after ? "is-drop-after" : "is-drop-before");
  });
  list.addEventListener("drop", (event) => {
    if (dragIndex < 0) return;
    event.preventDefault();
    const item = event.target.closest(itemSelector);
    const all = items();
    if (item && list.contains(item)) {
      let to = all.indexOf(item);
      if (item.classList.contains("is-drop-after")) to += 1;
      if (to > dragIndex) to -= 1;
      if (to !== dragIndex) onMove(dragIndex, to);
    }
    cleanup();
  });
  list.addEventListener("dragend", cleanup);
  function cleanup() {
    dragIndex = -1;
    items().forEach((el) => {
      el.classList.remove("is-dragging", "is-drop-before", "is-drop-after");
      el.draggable = false;
    });
  }
}

export function moveItem(array, from, to) {
  const [item] = array.splice(from, 1);
  array.splice(to, 0, item);
}

export function debounce(fn, ms) {
  let timer = null;
  const wrapped = (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
  wrapped.cancel = () => clearTimeout(timer);
  return wrapped;
}

export function slugify(text) {
  return String(text || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/, "");
}
