import { SHARDS, shardOf } from "../extension/core/host.js";
import { oddTarget } from "./target.mjs";
import { probeOf } from "./probe.mjs";

const HIDE = 0;
const STYLE = 1;
const PROCEDURAL = 2;
const SKIP = 3;

function styleText({ selector, action, tasks = [] }) {
  const media = tasks.find(([name]) => name === "matches-media")?.[1];
  const path = tasks.find(([name]) => name === "spath")?.[1];
  const target = `${selector}${path ?? ""}`;
  const body = action?.[0] === "style" ? action[1] : "display:none!important";
  const rule = `${target}{${body}}`;
  return media ? `@media ${media}{${rule}}` : rule;
}

export function classify(compiled) {
  if (!compiled.startsWith("{")) return { kind: HIDE, text: compiled };
  const { raw, cssable, ...filter } = JSON.parse(compiled);
  if (cssable) return { kind: STYLE, text: styleText(filter) };
  return { kind: PROCEDURAL, text: JSON.stringify(filter) };
}

const packed = map => Object.fromEntries([...map].sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, set]) => [key, set.size > 1 ? [...set] : [...set][0]]));

const trim = record => {
  const copy = record.map(set => [...set]);
  while (copy.length && !copy.at(-1).length) copy.pop();
  return copy;
};

class HostTable {
  constructor() {
    this.hosts = new Map();
    this.odd = new Map();
  }

  record(host) {
    const target = host.includes("/") ? this.odd : this.hosts;
    if (!target.has(host)) target.set(host, [new Set(), new Set(), new Set(), new Set()]);
    return target.get(host);
  }

  add(host, kind, text) {
    this.record(host)[kind].add(text);
  }
}

export function buildCosmetic(compiled) {
  const exceptions = new Set(compiled.genericExceptions.map(({ selector }) => selector));
  const low = new Map();
  const near = new Map();
  const high = new Set();
  const put = (map, key, selector) => {
    if (!map.has(key)) map.set(key, new Set());
    map.get(key).add(selector);
  };
  for (const { key, selector } of compiled.generic) {
    if (exceptions.has(selector)) continue;
    const probe = key ? { kind: "=", mark: key[0], text: key.slice(1) } : probeOf(selector);
    if (!probe) high.add(selector);
    else if (probe.kind === "=") put(low, probe.mark + probe.text, selector);
    else put(near, probe.kind + probe.mark + probe.text, selector);
  }
  const table = new HostTable();
  for (const [source, { matches = [], excludeMatches = [], rejected }] of compiled.specific) {
    if (rejected) continue;
    const { kind, text } = classify(source);
    for (const host of matches) {
      if (host === "*") continue;
      table.add(host, kind, text);
    }
    for (const host of excludeMatches) table.add(host, SKIP, text);
  }
  return {
    generic: {
      low: packed(low),
      near: packed(near),
      high: [...high],
      off: compiled.hiddenOff.filter(host => !host.includes("/")),
      on: compiled.hiddenOn.filter(host => !host.includes("/")),
    },
    hosts: table.hosts,
    odd: [...table.odd].map(([target, record]) => ({ ...oddTarget(target), record: trim(record) })),
  };
}

const CALLS = 4;
const CALLS_SKIP = 5;

export function buildShards(lists) {
  const shards = Array.from({ length: SHARDS }, () => ({}));
  const odd = {};
  const put = (record, slot, values) => {
    if (!values.length) return;
    while (record.length < slot) record.push([]);
    record[slot] = values;
  };
  const recordOf = (id, host) => {
    const shard = shards[shardOf(host.replace(/>>$/, ""))];
    return ((shard[id] ??= {})[host] ??= []);
  };
  for (const { id, cosmetic, calls } of lists) {
    for (const [host, sets] of cosmetic.hosts) {
      const record = recordOf(id, host);
      for (const [slot, set] of sets.entries()) put(record, slot, [...set]);
    }
    for (const [host, [run, skip]] of calls.hosts) {
      const record = recordOf(id, host);
      put(record, CALLS, [...run]);
      put(record, CALLS_SKIP, [...skip]);
    }
    const strange = new Map(cosmetic.odd.map(entry => [JSON.stringify([entry.host, entry.path]), { ...entry }]));
    for (const [target, [run, skip]] of calls.odd) {
      const place = oddTarget(target);
      const key = JSON.stringify([place.host, place.path]);
      if (!strange.has(key)) strange.set(key, { ...place, record: [] });
      const { record } = strange.get(key);
      put(record, CALLS, [...run]);
      put(record, CALLS_SKIP, [...skip]);
    }
    if (strange.size) odd[id] = [...strange.values()];
  }
  return { shards, odd };
}
