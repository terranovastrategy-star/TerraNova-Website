import { h, icon } from "./dom.js";

/** Wraps a control with label, hint and a data-field path for validation highlights. */
export function field(options, control) {
  const label = options.label
    ? h("label", { class: "field__label" },
      h("span", null, options.label, options.required ? h("span", { class: "req" }, " *") : null),
      options.aside || null)
    : null;
  return h("div", { class: "field", dataset: options.field ? { field: options.field } : null },
    label, control, options.hint ? h("div", { class: "field__hint" }, options.hint) : null);
}

/** Text input or textarea bound to obj[key]. */
export function textInput(options) {
  const { obj, key, ctx } = options;
  const counter = options.max ? h("span", { class: "field__counter" }) : null;
  const props = {
    class: (options.multiline ? "textarea" : "input") + (options.className ? " " + options.className : ""),
    placeholder: options.placeholder || "",
    rows: options.rows || 3,
    spellcheck: options.spellcheck === false ? "false" : "true",
    value: obj[key] == null ? "" : String(obj[key]),
    onInput: (event) => {
      obj[key] = event.target.value;
      updateCounter();
      if (options.onInput) options.onInput(event.target.value);
      ctx.changed();
    },
  };
  if (!options.multiline) props.type = options.type || "text";
  const control = h(options.multiline ? "textarea" : "input", props);
  if (options.multiline) control.value = props.value;
  function updateCounter() {
    if (!counter) return;
    const length = String(obj[key] || (options.fallback ? options.fallback() : "") || "").length;
    counter.textContent = length + " / " + options.max;
    counter.classList.toggle("is-over", length > options.max);
  }
  updateCounter();
  if (counter && options.fallback) ctx.watch(updateCounter);
  const wrapper = field(Object.assign({}, options, { aside: counter }), control);
  wrapper.input = control;
  return wrapper;
}

export function selectInput(options) {
  const { obj, key, ctx } = options;
  const control = h("select", {
    class: "select",
    onChange: (event) => {
      obj[key] = event.target.value;
      if (options.onChange) options.onChange(event.target.value);
      ctx.changed();
    },
  }, options.choices.map(([value, label]) => h("option", { value, selected: String(obj[key] ?? "") === value }, label)));
  return field(options, control);
}

export function checkbox(options) {
  const { obj, key, ctx } = options;
  const input = h("input", {
    type: "checkbox",
    checked: Boolean(obj[key]),
    onChange: (event) => {
      obj[key] = event.target.checked;
      if (options.onChange) options.onChange(event.target.checked);
      ctx.changed();
    },
  });
  return h("label", { class: "check", dataset: options.field ? { field: options.field } : null },
    input, h("span", { class: "check__text" }, h("span", null, options.label), options.hint ? h("small", null, options.hint) : null));
}

export function rangeInput(options) {
  const { obj, key, ctx } = options;
  const value = typeof obj[key] === "number" ? obj[key] : 0.5;
  const output = h("output", null, value.toFixed(2));
  const control = h("div", { class: "range" },
    h("input", {
      type: "range", min: "0", max: "1", step: "0.01", value: String(value),
      onInput: (event) => {
        obj[key] = Number(event.target.value);
        output.textContent = obj[key].toFixed(2);
        ctx.changed();
      },
    }), output);
  return field(options, control);
}

/** Chip input for string arrays (topics, regions, country codes). */
export function tagInput(options) {
  const { obj, key, ctx } = options;
  if (!Array.isArray(obj[key])) obj[key] = [];
  const listId = "tags-" + Math.random().toString(36).slice(2);
  const input = h("input", {
    list: listId,
    placeholder: options.placeholder || "Type and press Enter",
    onKeydown: (event) => {
      if (event.key === "Enter" || event.key === ",") {
        event.preventDefault();
        add(input.value);
      } else if (event.key === "Backspace" && !input.value && obj[key].length) {
        obj[key].pop();
        render();
        ctx.changed();
      }
    },
    onChange: () => { if (options.suggestions && options.suggestions.includes(input.value)) add(input.value); },
    onBlur: () => { if (input.value.trim()) add(input.value); },
  });
  const box = h("div", { class: "tags", onClick: (event) => { if (event.target === box) input.focus(); } });
  const datalist = h("datalist", { id: listId }, (options.suggestions || []).map((s) => h("option", { value: s })));
  function add(raw) {
    let value = String(raw || "").trim().replace(/,$/, "");
    if (options.transform) value = options.transform(value);
    input.value = "";
    if (!value || obj[key].includes(value)) return;
    obj[key].push(value);
    render();
    ctx.changed();
  }
  function render() {
    box.replaceChildren(...obj[key].map((value, index) => h("span", { class: "tag" }, value,
      h("button", { type: "button", "aria-label": "Remove " + value, onClick: () => { obj[key].splice(index, 1); render(); ctx.changed(); } }, icon("close")))),
    input, datalist);
  }
  render();
  return field(options, box);
}
