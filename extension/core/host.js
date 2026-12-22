const SECOND_LEVEL = new Set([
  "ac", "biz", "co", "com", "edu", "gob", "gov", "gouv", "id", "in", "info", "kiev", "kyiv",
  "mil", "msk", "ne", "net", "nom", "or", "org", "spb", "web",
]);

export const SHARDS = 128;
export const BROWSER_PAGES = "crystal.localhost";

export function siteLabel(host) {
  const parts = host.split(".");
  const last = parts.length - 1;
  if (last < 1) return host;
  const entity = parts[last] === "*";
  const nested = last > 1 && SECOND_LEVEL.has(parts[last - 1]) && (entity || parts[last].length === 2);
  return parts[nested ? last - 2 : last - 1];
}

export function hashText(text) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
  }
  return hash >>> 0;
}

export function shardOf(host) {
  return hashText(siteLabel(host)) % SHARDS;
}

export function parentHosts(host) {
  const list = [];
  for (let rest = host; rest;) {
    list.push(rest);
    const dot = rest.indexOf(".");
    rest = dot === -1 ? "" : rest.slice(dot + 1);
  }
  return list;
}

export function candidateHosts(host) {
  const parents = parentHosts(host);
  const list = new Set(parents);
  for (const parent of parents) {
    for (let rest = parent, dot; (dot = rest.lastIndexOf(".")) > 0;) {
      rest = rest.slice(0, dot);
      list.add(`${rest}.*`);
    }
  }
  return [...list];
}

export function hostOf(url) {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === "http:" || protocol === "https:" ? hostname.replace(/\.$/, "") : "";
  } catch {
    return "";
  }
}

export function siteOf(host) {
  return host.replace(/^www\d*\./, "");
}

export function hostCovered(host, sites) {
  return parentHosts(host).some(parent => sites.has(parent));
}
