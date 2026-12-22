import { applyDynamicRules, applyListRules, applyRulesets, openAnyway } from "./core/network.js";
import { applyScripts } from "./core/scripts.js";
import { change, settings } from "./core/store.js";
import { data, packaged, useStamp } from "./core/data.js";
import { forgetCosmetic, generalStyle, hideRule, siteFilters, siteStyle, tokenStyle } from "./core/cosmetic.js";
import { forgetPopups, isPopupAd, unwatchTab, watchedTab, watchTab } from "./core/popups.js";
import { forgetTab, noteBlocked, report, showBadge, startPage } from "./core/log.js";
import { hostCovered, hostOf, siteOf } from "./core/host.js";
import { checkFilters, filtersInfo, planChecks } from "./core/update.js";
import { russian } from "./core/words.js";

const BLOCKED = "net::ERR_BLOCKED_BY_CLIENT";
const WORKING = { 16: "icons/on-16.png", 32: "icons/on-32.png" };
const RESTING = { 16: "icons/off-16.png", 32: "icons/off-32.png" };
const MENU = "pick";

let queue = Promise.resolve();
const inOrder = work => {
  const next = queue.then(work, work);
  queue = next.catch(() => {});
  return next;
};

const quiet = promise => promise.catch(() => {});
const isOff = (current, host) => !current.on || hostCovered(host, new Set(current.off));

async function step(name, work) {
  try {
    await work();
  } catch (error) {
    console.warn(name, error);
  }
}

async function apply() {
  const current = await settings();
  forgetCosmetic();
  forgetPopups();
  await step("rulesets", () => applyRulesets(current));
  await step("rules", () => applyDynamicRules(current));
  await step("scripts", async () => applyScripts(current, (await (await fetch(packaged("info.json"))).json()).scripts));
  await step("lists", () => applyListRules(current));
  await step("badge", async () => {
    await showBadge(current.badge, current.crystal);
    await chrome.action.setIcon({ path: current.on ? WORKING : RESTING });
    await chrome.action.setBadgeBackgroundColor({ color: "#000000" });
    await quiet(chrome.action.setBadgeTextColor({ color: "#ffffff" }));
  });
}

const reapply = () => inOrder(apply);

async function paintTab(tabId, url) {
  const current = await settings();
  const host = hostOf(url);
  await quiet(chrome.action.setIcon({ tabId, path: host && isOff(current, host) ? RESTING : current.on ? WORKING : RESTING }));
}

async function showPicker(target, last) {
  const words = (await settings()).crystal ? await russian() : null;
  await chrome.scripting.executeScript({
    target,
    args: [words, last],
    func: (texts, useLast) => {
      self.crystalWords = texts;
      self.crystalPickLast = useLast;
    },
  });
  await chrome.scripting.executeScript({ target, files: ["content/picker.js"] });
}

const targetOf = ({ tab, documentId, frameId }) => ({ tabId: tab.id, ...(documentId ? { documentIds: [documentId] } : { frameIds: [frameId] }) });

async function insert(sender, css) {
  if (css) await quiet(chrome.scripting.insertCSS({ target: targetOf(sender), css, origin: "USER" }));
}

async function runCalls(sender, calls) {
  if (!calls.length) return;
  const target = targetOf(sender);
  await quiet(chrome.scripting.executeScript({ target, files: ["scripts/isolated-library.js"], injectImmediately: true }));
  await quiet(chrome.scripting.executeScript({
    target,
    injectImmediately: true,
    args: [calls],
    func: list => {
      for (const [name, ...values] of list) {
        try { self.crystalCalls[name](...values); } catch {}
      }
    },
  }));
}

const fromPage = {
  async page(place, sender) {
    const current = await settings();
    if (isOff(current, hostOf(sender.tab.url) || place.top)) return { on: false };
    const filters = await siteFilters(place, current);
    insert(sender, siteStyle(filters));
    runCalls(sender, filters.calls);
    generalStyle(filters, current).then(css => insert(sender, css));
    return { on: true, crystal: current.crystal, generic: filters.generic, procedural: filters.procedural };
  },
  async tokens({ tokens, ...place }, sender) {
    const current = await settings();
    if (isOff(current, hostOf(sender.tab.url) || place.top)) return false;
    await insert(sender, await tokenStyle(tokens, await siteFilters(place, current), current));
    return true;
  },
  async style({ css }, sender) {
    await insert(sender, css);
    return true;
  },
  async engine(_, sender) {
    await quiet(chrome.scripting.executeScript({ target: targetOf(sender), files: ["content/procedural.js"], injectImmediately: true }));
    return true;
  },
  async popup({ url }, sender) {
    const current = await settings();
    const from = hostOf(sender.tab.url);
    if (!current.popups || isOff(current, from) || !await isPopupAd(url, from, current)) return false;
    await noteBlocked(sender.tab.id, url);
    return true;
  },
  async hide({ host, selector }, sender) {
    const current = await settings();
    const site = siteOf(host);
    const list = [...new Set([...(current.hidden[site] ?? []), selector])];
    await change({ hidden: { ...current.hidden, [site]: list } });
    forgetCosmetic();
    await insert(sender, hideRule(selector));
    return true;
  },
};

const fromOwnPages = {
  async status({ tabId, url }) {
    const current = await settings();
    const host = hostOf(url);
    const { filters, latest } = await filtersInfo(current);
    return { on: current.on, host: siteOf(host), site: host ? !isOff(current, host) : false, filters, latest, ...await report(tabId) };
  },
  async everything() {
    const [current, info] = [await settings(), await (await fetch(packaged("info.json"))).json()];
    const { total, since } = await report(-1);
    return { settings: current, info, update: await filtersInfo(current), total, since };
  },
  async change({ patch }) {
    const next = await change(patch);
    await reapply();
    return next;
  },
  async site({ host, on }) {
    const current = await settings();
    const site = siteOf(host);
    const others = current.off.filter(name => name !== site && (!on || !hostCovered(site, new Set([name]))));
    await change({ off: on ? others : [...others, site].sort() });
    await reapply();
    return true;
  },
  async pick({ tabId }) {
    await showPicker({ tabId }, false);
    return true;
  },
  async open({ host }) {
    await openAnyway(host);
    return true;
  },
  async update() {
    return checkFilters(true, reapply);
  },
};

chrome.runtime.onMessage.addListener((message, sender, answer) => {
  const own = sender.origin === location.origin || sender.url?.startsWith(chrome.runtime.getURL(""));
  const handler = own ? fromOwnPages[message?.kind] : sender.tab && fromPage[message?.kind];
  if (!handler) return false;
  handler(message, sender).then(answer, error => {
    console.warn(message.kind, error);
    answer(null);
  });
  return true;
});

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === "update") inOrder(() => useStamp(""));
  reapply();
  planChecks();
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: MENU, title: chrome.i18n.getMessage("menuHide"), contexts: ["page", "image", "video", "frame", "link", "selection"] });
  });
});

chrome.runtime.onStartup.addListener(() => {
  reapply();
  planChecks();
});

chrome.alarms.onAlarm.addListener(() => checkFilters(false, reapply));

chrome.contextMenus.onClicked.addListener(async ({ menuItemId, frameId = 0 }, tab) => {
  if (menuItemId !== MENU || !tab?.id) return;
  await quiet(showPicker({ tabId: tab.id, frameIds: [frameId] }, true));
});

chrome.webRequest.onErrorOccurred.addListener(({ error, tabId, frameId, documentId, type, url }) => {
  if (error === BLOCKED) noteBlocked(tabId, url, frameId || type === "main_frame" ? undefined : documentId);
}, { urls: ["<all_urls>"] });

chrome.webNavigation.onCommitted.addListener(({ tabId, frameId, documentId, url }) => {
  if (frameId) return;
  startPage(tabId, documentId);
  paintTab(tabId, url);
});

async function closeIfAd(tabId, url) {
  const entry = watchedTab(tabId);
  if (!entry || !hostOf(url)) return;
  const current = await settings();
  if (!current.popups || isOff(current, entry.from)) return;
  if (!await isPopupAd(url, entry.from, current)) return;
  unwatchTab(tabId);
  await quiet(chrome.tabs.remove(tabId));
  await noteBlocked(entry.source, url);
}

chrome.webNavigation.onCreatedNavigationTarget.addListener(async ({ sourceTabId, tabId, url }) => {
  const source = await chrome.tabs.get(sourceTabId).catch(() => null);
  const from = hostOf(source?.url ?? "");
  if (!from) return;
  watchTab(tabId, from, sourceTabId);
  closeIfAd(tabId, url);
});

chrome.webNavigation.onBeforeNavigate.addListener(({ tabId, frameId, url }) => {
  if (!frameId) closeIfAd(tabId, url);
});

chrome.tabs.onRemoved.addListener(tabId => {
  unwatchTab(tabId);
  forgetTab(tabId);
});

settings().then(({ badge, crystal }) => showBadge(badge, crystal));
data("odd.json").catch(() => {});
