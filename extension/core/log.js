import { hostOf } from "./host.js";

const DELAY = 700;
const tabs = new Map();
const early = new Map();
let stats = { total: 0, since: 0 };
let ready;
let timer;
let badge = true;
let crystal = "";

const empty = page => ({ page, count: 0, hosts: new Map() });

function restore() {
  ready ??= (async () => {
    const [{ log = [] }, saved] = await Promise.all([chrome.storage.session.get("log"), chrome.storage.local.get("stats")]);
    stats = { total: 0, since: Date.now(), ...saved.stats };
    for (const [id, page, count, hosts] of log) tabs.set(id, { page, count, hosts: new Map(hosts) });
  })();
  return ready;
}

function save() {
  timer ??= setTimeout(() => {
    timer = undefined;
    const log = [...tabs].map(([id, { page, count, hosts }]) => [id, page, count, [...hosts]]);
    chrome.storage.session.set({ log }).catch(() => {});
    chrome.storage.local.set({ stats }).catch(() => {});
    for (const [tabId, entry] of tabs) if (entry.fresh) paint(tabId, entry);
  }, DELAY);
}

export const shortNumber = value => (value < 1000 ? String(value) : value < 10_000 ? `${Math.floor(value / 100) / 10}k` : `${Math.floor(value / 1000)}k`);

function paint(tabId, entry) {
  entry.fresh = false;
  if (crystal) chrome.tabs.sendMessage(tabId, { kind: "count", count: entry.count }, { frameId: 0 }).catch(() => {});
  else if (badge) chrome.action.setBadgeText({ tabId, text: shortNumber(entry.count) }).catch(() => {});
}

function entryFor(tabId, page) {
  const current = tabs.get(tabId);
  if (page && current?.page && current.page !== page) {
    if (early.get(tabId)?.page !== page) early.set(tabId, empty(page));
    return early.get(tabId);
  }
  if (!current) tabs.set(tabId, empty(page));
  return tabs.get(tabId);
}

export async function noteBlocked(tabId, url, page) {
  if (tabId < 0) return;
  await restore();
  const host = hostOf(url);
  if (!host) return;
  const entry = entryFor(tabId, page);
  entry.count++;
  entry.fresh = true;
  entry.hosts.set(host, (entry.hosts.get(host) ?? 0) + 1);
  stats.total++;
  save();
}

export async function startPage(tabId, page) {
  await restore();
  const current = tabs.get(tabId);
  if (page && current?.page === page) return;
  const waiting = early.get(tabId);
  early.delete(tabId);
  const next = waiting?.page === page ? waiting : empty(page);
  tabs.set(tabId, next);
  if (current?.count && !next.count) chrome.action.setBadgeText({ tabId, text: "" }).catch(() => {});
  save();
}

export async function forgetTab(tabId) {
  await restore();
  early.delete(tabId);
  if (tabs.delete(tabId)) save();
}

export async function report(tabId) {
  await restore();
  const entry = tabs.get(tabId);
  return {
    count: entry?.count ?? 0,
    hosts: entry ? [...entry.hosts].sort((a, b) => b[1] - a[1]) : [],
    total: stats.total,
    since: stats.since,
  };
}

export async function showBadge(value, key) {
  await restore();
  badge = value;
  crystal = key;
  if (crystal) return;
  for (const [tabId, entry] of tabs) {
    chrome.action.setBadgeText({ tabId, text: value && entry.count ? shortNumber(entry.count) : "" }).catch(() => {});
  }
}
