import { api } from "./api.js";
import { h, btn, icon, toast, modal, assetUrl, formatDateTime } from "./dom.js";
import { textInput } from "./fields.js";

const ACCEPT = ["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif"];
const MAX_BYTES = 25 * 1024 * 1024;
const WIDTHS = [800, 1600, 2400];

/* ---------- Upload processing (runs in the browser, no extra tools needed) ---------- */

function draw(bitmap, width, type, quality, background) {
  const height = Math.round((bitmap.height * width) / bitmap.width);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (background) {
    context.fillStyle = background;
    context.fillRect(0, 0, width, height);
  }
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, 0, 0, width, height);
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Could not process the image."))), type, quality));
}

function toBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** Keeps the original and creates WebP copies (800/1600/2400 px) plus a 1200 px JPEG for social cards. */
export async function uploadFile(file, onProgress) {
  if (!ACCEPT.includes(file.type)) throw new Error("Choose a JPEG, PNG, WebP, AVIF or GIF image.");
  if (file.size > MAX_BYTES) throw new Error("Images must be smaller than 25 MB.");
  const progress = onProgress || (() => {});
  progress("Reading " + file.name + "…");
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const widths = Array.from(new Set(WIDTHS.filter((w) => w < bitmap.width).concat(Math.min(bitmap.width, 2400)))).sort((a, b) => a - b);
  const variants = [];
  for (const width of widths) {
    progress("Creating " + width + " px copy…");
    const blob = await draw(bitmap, width, "image/webp", 0.82);
    if (blob.type !== "image/webp") throw new Error("This browser cannot create WebP images. Use Chrome or Edge.");
    variants.push({ width, data: await toBase64(blob) });
  }
  const social = await draw(bitmap, Math.min(bitmap.width, 1200), "image/jpeg", 0.85, "#ffffff");
  progress("Uploading…");
  const { image } = await api.post("/media", {
    name: file.name,
    width: bitmap.width,
    height: bitmap.height,
    original: await toBase64(file),
    variants,
    social: await toBase64(social),
  });
  bitmap.close();
  return image;
}

function pickFile() {
  return new Promise((resolve) => {
    const input = h("input", { type: "file", accept: ACCEPT.join(","), style: { display: "none" } });
    input.addEventListener("change", () => { resolve(input.files[0] || null); input.remove(); });
    document.body.append(input);
    input.click();
  });
}

function dropTarget(el, onFile) {
  el.addEventListener("dragover", (event) => {
    if (!Array.from(event.dataTransfer.types).includes("Files")) return;
    event.preventDefault();
    el.classList.add("is-over");
  });
  el.addEventListener("dragleave", () => el.classList.remove("is-over"));
  el.addEventListener("drop", (event) => {
    el.classList.remove("is-over");
    const file = event.dataTransfer.files && event.dataTransfer.files[0];
    if (!file) return;
    event.preventDefault();
    onFile(file);
  });
}

/* ---------- Library ---------- */

function libraryView({ onSelect, selected, page }) {
  let items = [];
  let filter = page ? "all" : "optimised";
  const grid = h("div", { class: "media-grid" });
  const progress = h("span", { class: "upload-progress" });
  const search = h("input", { class: "input", type: "search", placeholder: "Search by file name", onInput: render });
  const tabs = h("div", { class: "segmented" });
  const drop = h("div", { class: "dropzone" }, icon("upload"),
    h("span", null, "Drop an image here or "),
    btn("Upload image", async () => { const file = await pickFile(); if (file) upload(file); }, { small: true, variant: "dark" }),
    progress);
  dropTarget(drop, upload);

  async function upload(file) {
    try {
      const image = await uploadFile(file, (text) => { progress.textContent = text; });
      progress.textContent = "";
      toast("Uploaded " + file.name + ".", { kind: "ok" });
      await load();
      if (onSelect && !page) onSelect(image);
    } catch (err) {
      progress.textContent = "";
      toast(err.message, { kind: "error" });
    }
  }

  function renderTabs() {
    const options = [["optimised", "Web-optimised"], ["used", "Used in insights"], ["uploads", "Uploads"], ["all", "All files"]];
    tabs.replaceChildren(...options.map(([id, label]) => h("button", {
      type: "button", "aria-pressed": String(filter === id),
      onClick: () => { filter = id; renderTabs(); render(); },
    }, label)));
  }

  function render() {
    const q = search.value.trim().toLowerCase();
    const list = items.filter((item) =>
      (filter === "all" ||
        (filter === "optimised" && item.optimised) ||
        (filter === "used" && item.usedBy.length) ||
        (filter === "uploads" && item.folder.startsWith("assets/uploads"))) &&
      (!q || (item.name + " " + item.folder).toLowerCase().includes(q)));
    if (!list.length) {
      grid.replaceChildren(h("div", { class: "empty" }, "No images here."));
      return;
    }
    grid.replaceChildren(...list.map((item) => h("button", {
      type: "button",
      class: "media-item" + (selected && decodeURIComponent(selected) === decodeURIComponent(item.src) ? " is-selected" : ""),
      title: item.folder + "/" + item.name,
      onClick: () => (page ? showDetails(item) : onSelect(item.image)),
    },
    h("img", { src: assetUrl(item.src), alt: "", loading: "lazy" }),
    h("div", { class: "media-item__body" },
      h("div", { class: "media-item__name" }, item.name),
      h("div", { class: "media-item__meta" }, item.folder.replace(/^assets\//, "") + " · " + Math.max(1, Math.round(item.size / 1024)) + " KB"),
      item.usedBy.length ? h("div", { class: "media-item__used" }, "Used in " + item.usedBy.map((u) => u.title).join(", ")) : null))));
  }

  async function load() {
    grid.replaceChildren(h("div", { class: "empty" }, "Loading images…"));
    items = (await api.get("/media")).media;
    render();
  }

  renderTabs();
  load().catch((err) => grid.replaceChildren(h("div", { class: "banner banner--error" }, err.message)));
  return h("div", null, drop, h("div", { class: "media-toolbar" }, h("div", { class: "search" }, icon("search"), search), tabs), grid);
}

function showDetails(item) {
  modal({
    title: item.name,
    size: "medium",
    body: h("div", null,
      h("img", { src: assetUrl(item.src), alt: "", style: { width: "100%", borderRadius: "8px", display: "block", marginBottom: "1rem" } }),
      h("p", null, h("code", null, decodeURIComponent(item.src))),
      item.upload ? h("p", { class: "field__hint" }, "Uploaded " + formatDateTime(item.upload.uploadedAt) + " · original kept at " + item.upload.original +
        (item.upload.width ? " (" + item.upload.width + " × " + item.upload.height + " px)" : "")) : null,
      item.image.variants ? h("p", { class: "field__hint" }, "Responsive copies: " + item.image.variants.map((v) => v.width + " px").join(", ")) : null,
      h("div", { class: "section-label" }, "Used in"),
      item.usedBy.length
        ? h("div", { class: "btn-row" }, item.usedBy.map((u) => h("a", { class: "btn btn--small", href: "#/edit/" + u.id }, u.title)))
        : h("p", { class: "field__hint" }, "Not used in any insight.")),
  });
}

export function openLibrary(selected) {
  return new Promise((resolve) => {
    let result = null;
    const m = modal({
      title: "Choose an image",
      size: "wide",
      body: libraryView({ selected, onSelect: (image) => { result = image; m.close(); } }),
      onClose: () => resolve(result),
    });
  });
}

export async function renderMediaPage(main) {
  main.append(
    h("div", { class: "page__head" }, h("div", null, h("h1", null, "Media library"),
      h("p", null, "Every image in the site’s image folders, and which insights use it. Uploads keep their original file and get resized copies automatically."))),
    libraryView({ page: true }));
}

/* ---------- Image field ---------- */

const DEFAULT_CROPS = [{ label: "In the article · 16:10", ratio: "16 / 10" }];

/**
 * Edits owner[key] (an image object): choose/upload/replace, focal point,
 * alt text, caption, credit and fit. Crop previews use the site's frame ratios.
 */
export function imageField(options) {
  const { owner, key, ctx } = options;
  const crops = options.crops || DEFAULT_CROPS;
  const root = h("div", { dataset: { field: options.field } });
  render();
  return root;

  function image() {
    return owner[key] && owner[key].src ? owner[key] : null;
  }

  function setImage(next) {
    const previous = owner[key] || {};
    owner[key] = Object.assign({
      alt: previous.alt || "",
      caption: previous.caption || "",
    }, previous.credit ? { credit: previous.credit } : {}, previous.fit ? { fit: previous.fit } : {}, next);
    ctx.changed();
    render();
  }

  async function choose() {
    const picked = await openLibrary(image() && image().src);
    if (picked) setImage(picked);
  }

  async function upload(file) {
    const target = file || (await pickFile());
    if (!target) return;
    try {
      root.style.opacity = "0.6";
      const uploaded = await uploadFile(target);
      setImage(uploaded);
      toast("Image uploaded.", { kind: "ok" });
    } catch (err) {
      toast(err.message, { kind: "error" });
    } finally {
      root.style.opacity = "";
    }
  }

  function remove() {
    if (options.required) owner[key] = { src: "", alt: "", caption: "" };
    else delete owner[key];
    ctx.changed();
    render();
  }

  function render() {
    const img = image();
    if (!img) {
      const empty = h("div", { class: "imgf__empty" }, icon("image"),
        h("div", null, options.required ? "This image is required." : "No image."),
        h("div", { class: "btn-row" },
          btn("Choose from library", choose, { small: true, variant: "dark", icon: "image" }),
          btn("Upload", () => upload(), { small: true, icon: "upload" }),
          options.onRemoveField ? btn("Remove", options.onRemoveField, { small: true, variant: "ghost" }) : null),
        h("div", { class: "field__hint" }, "Or drop an image file here."));
      dropTarget(empty, upload);
      root.replaceChildren(empty);
      return;
    }

    const graphic = /(^|\/)graphics\//.test(decodeURIComponent(img.src));
    const contain = () => graphic || img.fit === "contain";
    const dot = h("div", { class: "imgf__dot" });
    const focalImg = h("img", { src: assetUrl(img.src), alt: "", draggable: "false" });
    const focalBox = h("div", { class: "imgf__focal", title: "Click or drag to set the focal point" }, focalImg, dot);
    const cropImgs = crops.map((crop) => h("img", { src: assetUrl(img.src), alt: "", style: { aspectRatio: crop.ratio } }));

    function paint() {
      const f = img.focal || { x: 50, y: 50 };
      dot.style.left = f.x + "%";
      dot.style.top = f.y + "%";
      cropImgs.forEach((el) => {
        el.style.objectPosition = f.x + "% " + f.y + "%";
        el.classList.toggle("is-contain", contain());
      });
    }

    let dragging = false;
    const setFromEvent = (event) => {
      const rect = focalImg.getBoundingClientRect();
      const x = Math.round(Math.min(100, Math.max(0, ((event.clientX - rect.left) / rect.width) * 100)));
      const y = Math.round(Math.min(100, Math.max(0, ((event.clientY - rect.top) / rect.height) * 100)));
      img.focal = { x, y };
      paint();
    };
    focalBox.addEventListener("pointerdown", (event) => { dragging = true; focalBox.setPointerCapture(event.pointerId); setFromEvent(event); });
    focalBox.addEventListener("pointermove", (event) => { if (dragging) setFromEvent(event); });
    focalBox.addEventListener("pointerup", () => { if (dragging) { dragging = false; ctx.changed(); } });
    paint();

    const fit = h("select", {
      class: "select",
      disabled: graphic,
      onChange: (event) => {
        if (event.target.value === "contain") img.fit = "contain";
        else delete img.fit;
        paint();
        ctx.changed();
      },
    }, h("option", { value: "cover", selected: img.fit !== "contain" }, "Crop to fill the frame"),
    h("option", { value: "contain", selected: img.fit === "contain" }, "Show the whole image"));

    const main = h("div", { class: "imgf__main" },
      h("div", null, focalBox, h("p", { class: "imgf__help" }, "Click the subject to keep it in frame when the image is cropped.")),
      h("div", { class: "imgf__crops" }, crops.map((crop, i) => h("div", { class: "imgf__crop" }, h("span", null, crop.label), cropImgs[i]))));

    const meta = h("div", { class: "imgf__meta" },
      textInput({ label: "Alt text", required: true, obj: img, key: "alt", ctx, field: options.field + ".alt", multiline: true, rows: 2,
        hint: "Describe what the image shows, for screen readers and search engines." }),
      options.caption === false ? null : textInput({ label: "Caption", obj: img, key: "caption", ctx, multiline: true, rows: 2, field: options.field + ".caption" }),
      options.caption === false ? null : h("div", { class: "field-row" },
        textInput({ label: "Credit", obj: img, key: "credit", ctx, placeholder: "e.g. Photo: Keystone" }),
        h("div", { class: "field" }, h("label", { class: "field__label" }, "Display"), fit,
          graphic ? h("div", { class: "field__hint" }, "Diagrams in graphics/ are always shown whole.") : null)));

    const file = h("div", { class: "imgf__file" }, icon("image"), h("code", { title: decodeURIComponent(img.src) }, decodeURIComponent(img.src)),
      btn("Replace", choose, { small: true }),
      btn("Upload new", () => upload(), { small: true, icon: "upload" }),
      img.focal ? btn("Reset focus", () => { delete img.focal; paint(); ctx.changed(); }, { small: true, variant: "ghost" }) : null,
      btn("", options.onRemoveField || remove, { small: true, variant: "ghost", icon: "trash", title: "Remove image" }));

    const box = h("div", { class: "imgf" }, main, meta, file);
    dropTarget(box, upload);
    root.replaceChildren(box);
  }
}
