import { hostCovered, hostOf, siteLabel } from "./host.js";
import { data } from "./data.js";
import { activeLists } from "./store.js";

const WATCHED_FOR = 8000;
const opened = new Map();
let compiled;

export function forgetPopups() {
  compiled = undefined;
}

const prepare = ({ hosts, rules }) => ({
  hosts: new Set(hosts),
  rules: rules.map(rule => ({
    ...rule,
    hosts: rule.hosts && new Set(rule.hosts),
    not: rule.not && new Set(rule.not),
    from: rule.from && new Set(rule.from),
    notFrom: rule.notFrom && new Set(rule.notFrom),
    regex: rule.regex && new RegExp(rule.regex, rule.exact ? "" : "i"),
  })),
});

function groups(current) {
  compiled ??= data("popups.json").then(all => activeLists(current).filter(id => all[id]).map(id => ({
    block: prepare(all[id].block),
    allow: prepare(all[id].allow),
  })));
  return compiled;
}

const fits = (rule, url, host, from) =>
  (!rule.hosts || hostCovered(host, rule.hosts))
  && (!rule.not || !hostCovered(host, rule.not))
  && (!rule.from || hostCovered(from, rule.from))
  && (!rule.notFrom || !hostCovered(from, rule.notFrom))
  && (!rule.party || (rule.party === "thirdParty") === (siteLabel(host) !== siteLabel(from)))
  && (!rule.regex || rule.regex.test(url));

const caught = (set, url, host, from) => hostCovered(host, set.hosts) || set.rules.some(rule => fits(rule, url, host, from));

export async function isPopupAd(url, from, current) {
  const host = hostOf(url);
  if (!host || host === from) return false;
  const list = await groups(current);
  if (list.some(({ allow }) => caught(allow, url, host, from))) return false;
  return list.some(({ block }) => caught(block, url, host, from));
}

export function watchTab(tabId, from, source) {
  opened.set(tabId, { from, source, until: Date.now() + WATCHED_FOR });
}

export function watchedTab(tabId) {
  const entry = opened.get(tabId);
  if (entry && entry.until < Date.now()) {
    opened.delete(tabId);
    return undefined;
  }
  return entry;
}

export const unwatchTab = tabId => opened.delete(tabId);
