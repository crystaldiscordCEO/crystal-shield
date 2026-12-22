import { candidateHosts, hostCovered, parentHosts, shardOf, siteLabel, siteOf } from "./host.js";
import { data, forget } from "./data.js";
import { activeLists } from "./store.js";

const HIDE = 0;
const STYLE = 1;
const PROCEDURAL = 2;
const SKIP = 3;
const CALLS = 4;
const CALLS_SKIP = 5;
const SLOTS = 6;
const EVERYTHING = "*";
const REMEMBERED = 60;

const known = new Map();
let general;

export const hideRule = selector => `${selector}{display:none!important}`;

export function forgetCosmetic() {
  known.clear();
  general = undefined;
}

const escapeRegex = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const PROBES = {
  "^": (mark, text) => `${mark}${text}`,
  "$": (mark, text) => `${mark}.*${text}$`,
  "*": (mark, text) => `${mark}.*${text}`,
};

function nearFilters(entries) {
  const list = [...entries].map(([key, selectors]) => ({
    source: PROBES[key[0]](escapeRegex(key[1]), escapeRegex(key.slice(2))),
    selectors,
  }));
  if (!list.length) return () => [];
  const any = new RegExp(`^(?:${list.map(({ source }) => source).join("|")})`);
  const rules = list.map(({ source, selectors }) => ({ regex: new RegExp(`^${source}`), selectors }));
  return token => (any.test(token) ? rules.filter(({ regex }) => regex.test(token)).flatMap(({ selectors }) => selectors) : []);
}

const addTo = (map, key, selectors) => map.set(key, map.has(key) ? [map.get(key), selectors].flat() : selectors);

function generalFilters(current) {
  general ??= (async () => {
    const low = new Map();
    const near = new Map();
    const high = new Set();
    const off = new Set();
    const on = new Set();
    for (const id of activeLists(current)) {
      const path = `generic/${id}.json`;
      const part = await data(path);
      forget(path);
      for (const [token, selectors] of Object.entries(part.low)) addTo(low, token, selectors);
      for (const [probe, selectors] of Object.entries(part.near)) addTo(near, probe, selectors);
      for (const selector of part.high) high.add(selector);
      for (const host of part.off) off.add(host);
      for (const host of part.on) on.add(host);
    }
    return { low, near: nearFilters(near), high: [...high], text: [...high].map(hideRule).join("\n"), off, on };
  })();
  return general;
}

const sameSite = host => {
  const label = siteLabel(host);
  return candidateHosts(host).filter(candidate => candidate.includes(".") && siteLabel(candidate) === label);
};

function take(result, record) {
  if (!record) return;
  for (const [slot, values] of record.entries()) for (const value of values) result[slot].add(value);
}

async function gather(host, top, path, current) {
  const ids = activeLists(current);
  const result = Array.from({ length: SLOTS }, () => new Set());
  const own = sameSite(host);
  const [site, odd] = await Promise.all([data(`sites/${shardOf(host)}.json`), data("odd.json")]);
  for (const id of ids) {
    for (const key of own) take(result, site[id]?.[key]);
    for (const entry of odd[id] ?? []) {
      if (new RegExp(entry.host).test(host) && (!entry.path || new RegExp(entry.path).test(path))) take(result, entry.record);
    }
  }
  if (top && top !== host) {
    const outer = await data(`sites/${shardOf(top)}.json`);
    for (const id of ids) for (const key of sameSite(top)) take(result, outer[id]?.[`${key}>>`]);
  }
  return result;
}

export async function siteFilters({ host, top, path }, current) {
  const name = `${host} ${top} ${path}`;
  if (known.has(name)) return known.get(name);
  const work = (async () => {
    const [filters, found] = await Promise.all([generalFilters(current), gather(host, top, path, current)]);
    const skip = found[SKIP];
    const keep = set => [...set].filter(text => !skip.has(text));
    const names = [EVERYTHING, ...parentHosts(host)];
    const mine = names.flatMap(name => [...(current.hidden[siteOf(name)] ?? []), ...(current.ownHide[siteOf(name)] ?? [])]);
    const covered = hostCovered(host, filters.off) && !hostCovered(host, filters.on);
    const silent = found[CALLS_SKIP].has(EVERYTHING);
    return {
      hide: [...new Set([...keep(found[HIDE]), ...mine])],
      style: keep(found[STYLE]),
      procedural: keep(found[PROCEDURAL]).map(text => JSON.parse(text)),
      calls: silent ? [] : [...found[CALLS]].filter(text => !found[CALLS_SKIP].has(text)).map(text => JSON.parse(text)),
      generic: !covered,
      skip,
    };
  })();
  known.set(name, work);
  if (known.size > REMEMBERED) known.delete(known.keys().next().value);
  work.catch(() => known.delete(name));
  return work;
}

export const siteStyle = filters => [...filters.hide.map(hideRule), ...filters.style].join("\n");

export async function generalStyle(filters, current) {
  if (!filters.generic || !activeLists(current).length) return "";
  const { high, text } = await generalFilters(current);
  if (!high.some(selector => filters.skip.has(selector))) return text;
  return high.filter(selector => !filters.skip.has(selector)).map(hideRule).join("\n");
}

export async function tokenStyle(tokens, filters, current) {
  if (!filters.generic) return "";
  const { low, near } = await generalFilters(current);
  const found = new Set();
  for (const token of tokens) {
    for (const selector of [low.get(token) ?? [], near(token)].flat()) if (!filters.skip.has(selector)) found.add(selector);
  }
  return [...found].map(hideRule).join("\n");
}
