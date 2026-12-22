const HOST = /^(?:[a-z0-9а-яёіїєґ_-]+\.)*[a-z0-9а-яёіїєґ_-]+$/i;
const PATTERN = /^(?=.*[./|*^=&?_:-])[\x21-\x7e]+$/;

export const EVERYWHERE = "*";

const toHost = text => {
  try {
    return new URL(`http://${text}`).hostname;
  } catch {
    return "";
  }
};

function cosmeticRule(line, isSelector) {
  const at = line.indexOf("##");
  const selector = line.slice(at + 2).trim();
  if (!selector || selector.startsWith("+js(") || selector.startsWith("^") || !isSelector(selector)) return null;
  const names = line.slice(0, at).split(",").map(name => name.trim()).filter(Boolean);
  if (!names.every(name => HOST.test(name))) return null;
  return { hosts: names.length ? names.map(toHost) : [EVERYWHERE], selector };
}

function networkRule(line) {
  const allow = line.startsWith("@@");
  const body = allow ? line.slice(2) : line;
  const host = /^(?:\|\|)?([^/^*|$]+)\^?$/.exec(body)?.[1];
  if (host && HOST.test(host) && host.includes(".")) return { allow, host: toHost(host) };
  if (body.length < 4 || body.includes("$") || !PATTERN.test(body) || body.startsWith("||*")) return null;
  return { allow, filter: body };
}

export function parseRules(text, isSelector = () => true) {
  const network = [];
  const hide = {};
  const errors = [];
  for (const [index, raw] of text.split("\n").entries()) {
    const line = raw.trim();
    if (!line || line.startsWith("!")) continue;
    if (line.includes("##")) {
      const rule = cosmeticRule(line, isSelector);
      if (!rule) errors.push({ line: index + 1, text: line });
      else for (const host of rule.hosts) (hide[host] ??= []).push(rule.selector);
      continue;
    }
    const rule = networkRule(line);
    if (rule) network.push(rule);
    else errors.push({ line: index + 1, text: line });
  }
  return { network, hide, errors };
}
