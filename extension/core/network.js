import { currentStamp, data } from "./data.js";
import { activeLists, LISTS } from "./store.js";
import { BROWSER_PAGES } from "./host.js";

const SITES = 1;
const SITES_INSIDE = 2;
const PAGES = 3;
const OWN = 100;
const OWN_LIMIT = 1000;
const FRESH = 10_000;
const FRESH_LIMIT = 24_000;
const SPECIAL_LIMIT = 4500;
const REGEX_LIMIT = 900;
const CHUNK = 1000;
const TRUST = 1_000_000;
const PAGE_PRIORITY = 29;
const PASS_PRIORITY = 30;
const OWN_BLOCK = 50;
const OWN_ALLOW = 60;

const EVERY_TYPE = [
  "sub_frame", "stylesheet", "script", "image", "font", "object", "xmlhttprequest", "ping", "csp_report",
  "media", "websocket", "webtransport", "webbundle", "other",
];

export async function applyRulesets(current) {
  const wanted = new Set(activeLists(current));
  const enabled = new Set(await chrome.declarativeNetRequest.getEnabledRulesets());
  const enableRulesetIds = LISTS.filter(id => wanted.has(id) && !enabled.has(id));
  const disableRulesetIds = LISTS.filter(id => !wanted.has(id) && enabled.has(id));
  if (!enableRulesetIds.length && !disableRulesetIds.length) return;
  await chrome.declarativeNetRequest.updateEnabledRulesets({ enableRulesetIds, disableRulesetIds });
}

const named = hosts => hosts.filter(host => !host.includes(":"));

const siteRules = hosts => [
  { id: SITES, priority: TRUST, action: { type: "allowAllRequests" }, condition: { requestDomains: hosts, resourceTypes: ["main_frame"] } },
  { id: SITES_INSIDE, priority: TRUST, action: { type: "allow" }, condition: { initiatorDomains: hosts, resourceTypes: EVERY_TYPE } },
];

async function pageRules(current) {
  if (!current.on || !current.lists.malware) return [];
  const requestDomains = (await data("pages.json")).filter(host => !current.off.includes(host));
  if (!requestDomains.length) return [];
  return [{
    id: PAGES,
    priority: PAGE_PRIORITY,
    action: { type: "redirect", redirect: { regexSubstitution: `${chrome.runtime.getURL("ui/blocked.html")}#\\0` } },
    condition: { regexFilter: "^https?://.*", requestDomains, resourceTypes: ["main_frame"] },
  }];
}

export function ownRules(list) {
  return list.slice(0, OWN_LIMIT).map(({ allow, host, filter }, index) => ({
    id: OWN + index,
    priority: allow ? OWN_ALLOW : OWN_BLOCK,
    action: { type: allow ? "allow" : "block" },
    condition: { ...(host ? { requestDomains: [host] } : { urlFilter: filter }), resourceTypes: EVERY_TYPE },
  }));
}

const OWN_IDS = Array.from({ length: OWN + OWN_LIMIT }, (_, index) => index + 1);

export async function applyDynamicRules(current) {
  const signature = JSON.stringify([chrome.runtime.getManifest().version, await currentStamp(), current.on, current.lists.malware, current.off, current.own]);
  const { ownRules: done } = await chrome.storage.local.get("ownRules");
  if (done === signature) return;
  await chrome.storage.local.remove("ownRules");
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: OWN_IDS,
    addRules: [...siteRules([BROWSER_PAGES, ...named(current.off)]), ...await pageRules(current)],
  });
  if (current.on) await addInParts(ownRules(current.own));
  await chrome.storage.local.set({ ownRules: signature });
}

async function usable(rules) {
  const kept = [];
  let special = 0;
  let regex = 0;
  for (const rule of rules) {
    const { regexFilter, isUrlFilterCaseSensitive } = rule.condition;
    if (rule.action.type === "redirect" || rule.action.type === "modifyHeaders") {
      if (++special > SPECIAL_LIMIT) continue;
    }
    if (regexFilter) {
      if (++regex > REGEX_LIMIT) continue;
      const { isSupported } = await chrome.declarativeNetRequest.isRegexSupported({ regex: regexFilter, isCaseSensitive: isUrlFilterCaseSensitive === true });
      if (!isSupported) continue;
    }
    kept.push(rule);
    if (kept.length >= FRESH_LIMIT) break;
  }
  return kept;
}

async function addInParts(rules) {
  if (!rules.length) return;
  try {
    await chrome.declarativeNetRequest.updateDynamicRules({ addRules: rules });
  } catch (error) {
    if (rules.length === 1) {
      console.warn("rule", error.message);
      return;
    }
    const half = rules.length >> 1;
    await addInParts(rules.slice(0, half));
    await addInParts(rules.slice(half));
  }
}

export async function applyListRules(current) {
  const stamp = await currentStamp();
  const active = activeLists(current);
  const signature = JSON.stringify([chrome.runtime.getManifest().version, stamp, active]);
  const { listRules } = await chrome.storage.local.get("listRules");
  if (listRules === signature) return;
  await chrome.storage.local.remove("listRules");
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  const removeRuleIds = existing.map(rule => rule.id).filter(id => id >= FRESH);
  if (removeRuleIds.length) await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds });
  const wanted = [];
  for (const id of LISTS) {
    const { add, off } = stamp ? await data(`changes/${id}.json`) : { add: [], off: [] };
    const asleep = await chrome.declarativeNetRequest.getDisabledRuleIds({ rulesetId: id });
    const disableRuleIds = off.slice(0, SPECIAL_LIMIT);
    const enableRuleIds = asleep.filter(rule => !disableRuleIds.includes(rule));
    if (disableRuleIds.length || enableRuleIds.length) await chrome.declarativeNetRequest.updateStaticRules({ rulesetId: id, disableRuleIds, enableRuleIds });
    if (active.includes(id)) wanted.push(...await data(`regex/${id}.json`), ...add);
  }
  const rules = (await usable(wanted)).map((rule, index) => ({ ...rule, id: FRESH + index }));
  for (let start = 0; start < rules.length; start += CHUNK) await addInParts(rules.slice(start, start + CHUNK));
  await chrome.storage.local.set({ listRules: signature });
}

export async function openAnyway(host) {
  const existing = await chrome.declarativeNetRequest.getSessionRules();
  const id = Math.max(0, ...existing.map(rule => rule.id)) + 1;
  await chrome.declarativeNetRequest.updateSessionRules({
    addRules: [{ id, priority: PASS_PRIORITY, action: { type: "allow" }, condition: { requestDomains: [host], resourceTypes: ["main_frame"] } }],
  });
}
