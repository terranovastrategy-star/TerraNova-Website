/**
 * Writes plain data as a JavaScript literal in the hand-written style of
 * js/insights-data.js: unquoted keys, two-space indent, trailing commas.
 */
const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const INLINE_OBJECT_WIDTH = 80;
const ALWAYS_MULTILINE = new Set(["text"]);

function isPrimitive(value) {
  return value === null || typeof value !== "object";
}

function key(name) {
  return IDENT.test(name) ? name : JSON.stringify(name);
}

function inline(value) {
  if (isPrimitive(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(inline).join(", ") + "]";
  const entries = Object.keys(value).map((name) => key(name) + ": " + inline(value[name]));
  return entries.length ? "{ " + entries.join(", ") + " }" : "{}";
}

function fitsInline(value, prefix, parentKey) {
  if (Array.isArray(value)) {
    return value.every(isPrimitive) && !(ALWAYS_MULTILINE.has(parentKey) && value.length);
  }
  const values = Object.values(value);
  if (!values.every(isPrimitive)) return false;
  return (prefix + inline(value) + ",").length <= INLINE_OBJECT_WIDTH;
}

function literal(value, indent, parentKey, prefix) {
  if (isPrimitive(value)) return JSON.stringify(value);
  if (fitsInline(value, prefix, parentKey)) return inline(value);
  const inner = indent + "  ";
  if (Array.isArray(value)) {
    const items = value.map((item) => inner + literal(item, inner, "", inner) + ",");
    return "[\n" + items.join("\n") + "\n" + indent + "]";
  }
  const lines = Object.keys(value)
    .filter((name) => value[name] !== undefined)
    .map((name) => {
      const head = inner + key(name) + ": ";
      return head + literal(value[name], inner, name, head) + ",";
    });
  return "{\n" + lines.join("\n") + "\n" + indent + "}";
}

function toLiteral(value) {
  return literal(value, "", "", "");
}

module.exports = { toLiteral };
