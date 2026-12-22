const CONDITION = /\[\s*(class|id)\s*([\^*$]?=)\s*(?:"([^"]*)"|'([^']*)'|([\w-]+))\s*(i?)\s*\]/g;
const MARKS = { class: ".", id: "#" };

export function withoutNested(selector) {
  let out = "";
  let depth = 0;
  let quote = "";
  for (let index = 0; index < selector.length; index++) {
    const char = selector[index];
    if (char === "\\") {
      if (!depth) out += char + (selector[index + 1] ?? "");
      index++;
      continue;
    }
    if (quote) {
      if (char === quote) quote = "";
    } else if (char === "\"" || char === "'") {
      quote = char;
    } else if (char === "(") {
      depth++;
    } else if (char === ")") {
      depth--;
      continue;
    }
    if (!depth) out += char;
  }
  return out;
}

const hasList = selector => /,/.test(selector.replace(/"[^"]*"|'[^']*'/g, ""));

export function probeOf(selector) {
  const plain = withoutNested(selector);
  if (hasList(plain)) return null;
  let best = null;
  for (const [, name, sign, double, single, bare, flag] of plain.matchAll(CONDITION)) {
    if (flag) continue;
    const value = double ?? single ?? bare ?? "";
    const mark = MARKS[name];
    const words = value.split(/\s+/);
    const candidates = [];
    if (sign === "=") {
      const word = words.find(Boolean);
      if (word) candidates.push({ kind: "=", mark, text: word });
    } else if (words.length === 1) {
      if (value) candidates.push({ kind: sign[0], mark, text: value });
    } else {
      for (const word of words) if (word) candidates.push({ kind: "*", mark, text: word });
    }
    for (const candidate of candidates) {
      const weight = candidate.text.length + (candidate.kind === "=" ? 100 : candidate.kind === "*" ? 0 : 1);
      if (!best || weight > best.weight) best = { ...candidate, weight };
    }
  }
  if (!best || (best.kind !== "=" && best.text.length < 3)) return null;
  const { kind, mark, text } = best;
  return { kind, mark, text };
}
