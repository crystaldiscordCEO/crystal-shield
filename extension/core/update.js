import { currentStamp, packaged, storeName, useStamp } from "./data.js";
import { LISTS } from "./store.js";
import { SHARDS } from "./host.js";

const FEEDS = [
  "https://raw.githubusercontent.com/crystaldiscordCEO/crystal-shield/filters/",
  "https://cdn.jsdelivr.net/gh/crystaldiscordCEO/crystal-shield@filters/",
];
const FORMAT = 1;
const NAME = "filters";
const DAY = 1440;
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const VERSION = /^\d+(\.\d+){1,3}$/;
const PLAIN = ["odd.json", "popups.json", "pages.json"];

let running;

export async function planChecks() {
  if (await chrome.alarms.get(NAME)) return;
  await chrome.alarms.create(NAME, { delayInMinutes: 3 + Math.random() * 15, periodInMinutes: DAY });
}

const packagedInfo = async () => (await fetch(packaged("info.json"))).json();

export async function filtersInfo({ crystal } = {}) {
  const [info, stamp, { check }] = await Promise.all([packagedInfo(), currentStamp(), chrome.storage.local.get("check")]);
  return { filters: stamp || info.built, checked: check?.at ?? 0, failed: check?.failed ?? false, latest: !crystal && newer(check?.latest, info.version) ? check.latest : "" };
}

export function newer(candidate, current) {
  if (!VERSION.test(candidate ?? "")) return false;
  const [a, b] = [candidate, current].map(text => text.split(".").map(Number));
  for (let index = 0; index < 4; index++) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference) return difference > 0;
  }
  return false;
}

const stable = value => {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  return value;
};

export const ruleKey = ({ id, ...rule }) => JSON.stringify(stable(rule));

export function isHarmless({ action, condition }) {
  if (!condition || typeof condition !== "object") return false;
  if (["block", "allow", "allowAllRequests"].includes(action?.type)) return true;
  if (action?.type === "modifyHeaders") {
    return !action.requestHeaders && action.responseHeaders?.every(({ header, operation }) =>
      (operation === "append" && ["content-security-policy", "permissions-policy"].includes(header)) || operation === "remove");
  }
  if (action?.type !== "redirect") return false;
  const { extensionPath, transform, ...other } = action.redirect ?? {};
  if (Object.keys(other).length) return false;
  if (extensionPath) return extensionPath.startsWith("/web/") && !transform;
  const { query, queryTransform, ...rest } = transform ?? {};
  if (Object.keys(rest).length) return false;
  if (queryTransform) return Array.isArray(queryTransform.removeParams) && Object.keys(queryTransform).length === 1;
  return query === "";
}

export function compareRules(before, after) {
  const old = new Map(before.map(rule => [ruleKey(rule), rule.id]));
  const add = [];
  for (const rule of after) {
    const key = ruleKey(rule);
    if (old.delete(key)) continue;
    if (isHarmless(rule)) add.push({ action: rule.action, condition: rule.condition, priority: rule.priority });
  }
  return { add, off: [...old.values()] };
}

const digest = async text => {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
};

async function read(address, sum) {
  const response = await fetch(address, { cache: "no-store" });
  if (!response.ok) throw new Error(`${address}: ${response.status}`);
  const text = await response.text();
  if (sum && await digest(text) !== sum) throw new Error(`${address}: checksum`);
  return JSON.parse(text);
}

async function download(feed, base) {
  const store = await caches.open(storeName(feed.stamp));
  const put = (path, value) => store.put(`https://crystal.shield/${path}`, new Response(JSON.stringify(value), { headers: { "content-type": "application/json" } }));
  const get = path => {
    const sum = feed.files?.[path];
    if (!sum) throw new Error(`${path}: missing`);
    return read(`${base}${path}`, sum);
  };
  for (const path of PLAIN) await put(path, await get(path));
  for (const id of LISTS) {
    await put(`generic/${id}.json`, await get(`generic/${id}.json`));
    await put(`regex/${id}.json`, (await get(`regex/${id}.json`)).filter(isHarmless));
    const before = await (await fetch(packaged(`rules/${id}.json`))).json();
    await put(`changes/${id}.json`, compareRules(before, await get(`rules/${id}.json`)));
  }
  const sites = await get("sites.json");
  if (!Array.isArray(sites) || sites.length !== SHARDS) throw new Error("sites.json");
  for (const [index, shard] of sites.entries()) await put(`sites/${index}.json`, shard);
}

async function checkAt(base, reapply) {
  const feed = await read(`${base}feed.json?at=${Date.now()}`);
  if (feed.format !== FORMAT || !STAMP.test(feed.stamp)) throw new Error("feed.json");
  const info = await packagedInfo();
  const present = await currentStamp() || info.built;
  const result = { at: Date.now(), latest: feed.version };
  if (feed.stamp <= present) {
    await chrome.storage.local.set({ check: result });
    return { state: "fresh" };
  }
  await download(feed, base);
  await useStamp(feed.stamp);
  await chrome.storage.local.set({ check: result });
  await reapply();
  return { state: "updated" };
}

async function check(force, reapply) {
  const { check: last, feed: custom } = await chrome.storage.local.get(["check", "feed"]);
  if (!force && last?.at && Date.now() - last.at < DAY * 30_000) return { state: "fresh" };
  for (const base of custom ?? FEEDS) {
    try {
      return await checkAt(base, reapply);
    } catch (error) {
      console.warn("filters", error);
    }
  }
  await chrome.storage.local.set({ check: { ...last, at: Date.now(), failed: true } });
  return { state: "failed" };
}

export function checkFilters(force, reapply) {
  running ??= check(force, reapply).finally(() => { running = undefined; });
  return running;
}
