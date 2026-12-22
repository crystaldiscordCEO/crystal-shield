import { patternToRegex } from "./pattern.mjs";

const ACTIONS = new Set(["allow", "allowAllRequests", "block", "redirect", "modifyHeaders"]);
const DOMAIN_FIELDS = ["initiatorDomains", "excludedInitiatorDomains", "requestDomains", "excludedRequestDomains"];
const HOST_PATTERN = /^\|\|([a-z0-9.-]+)\^$/;

const isEmpty = value => value === undefined || value === null || (Array.isArray(value) && !value.length);

export function pruneHosts(hosts) {
  const all = new Set(hosts);
  return [...all].filter(host => {
    for (let dot = host.indexOf("."); dot !== -1; dot = host.indexOf(".", dot + 1)) {
      if (all.has(host.slice(dot + 1))) return false;
    }
    return true;
  }).sort();
}

function clean(rule) {
  const condition = {};
  for (const [key, value] of Object.entries(rule.condition ?? {})) {
    if (isEmpty(value)) continue;
    condition[key] = DOMAIN_FIELDS.includes(key) ? pruneHosts(value) : Array.isArray(value) ? [...new Set(value)] : value;
  }
  const host = HOST_PATTERN.exec(condition.urlFilter ?? "")?.[1];
  if (host && !condition.requestDomains) {
    delete condition.urlFilter;
    condition.requestDomains = [host];
  }
  const action = Object.fromEntries(Object.entries(rule.action).filter(([, value]) => value !== undefined));
  return { priority: rule.priority ?? 1, action, condition };
}

function ownSite(condition) {
  const { initiatorDomains, excludedInitiatorDomains, ...rest } = condition;
  if (initiatorDomains) rest.requestDomains = pruneHosts([...(rest.requestDomains ?? []), ...initiatorDomains]);
  if (excludedInitiatorDomains) rest.excludedRequestDomains = pruneHosts([...(rest.excludedRequestDomains ?? []), ...excludedInitiatorDomains]);
  return rest;
}

const withTypes = (condition, types) => ({ ...condition, resourceTypes: types });

function split(rule, out) {
  const { action, condition } = rule;
  const push = next => out.network.push({ ...rule, condition: next });
  if (condition.excludedResourceTypes) {
    const kept = condition.excludedResourceTypes.filter(type => type !== "popup");
    if (!kept.length) delete condition.excludedResourceTypes;
    else condition.excludedResourceTypes = kept;
  }
  const types = condition.resourceTypes;
  if (!types) {
    const bare = !condition.urlFilter && !condition.regexFilter && !condition.excludedResourceTypes && !condition.domainType && !condition.initiatorDomains && !condition.excludedInitiatorDomains;
    if (action.type === "block" && bare && condition.requestDomains) out.hosts.push(...condition.requestDomains);
    push(condition);
    return;
  }
  if (types.includes("popup") && (action.type === "block" || action.type === "allow")) {
    const { resourceTypes, ...rest } = condition;
    out.popups.push({ type: action.type, important: rule.priority >= 40, condition: rest });
  }
  const main = types.includes("main_frame");
  const other = types.filter(type => type !== "popup" && type !== "main_frame");
  if (action.type === "modifyHeaders") {
    const kept = types.filter(type => type !== "popup");
    if (kept.length) push(withTypes(ownSite(condition), kept));
    return;
  }
  if (main) {
    const page = ownSite(condition);
    const plain = page.requestDomains && !page.urlFilter && !page.regexFilter && !page.domainType && !page.excludedRequestDomains;
    if (action.type === "block" && plain) out.pages.push(...page.requestDomains);
    push(withTypes(page, ["main_frame"]));
  }
  if (other.length) push(withTypes(condition, other));
}

const stable = value => {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  return value;
};

export const ruleKey = rule => JSON.stringify(stable({ action: rule.action, condition: rule.condition, priority: rule.priority }));

function mergeBy(rules, field, blockers = []) {
  const groups = new Map();
  const out = [];
  for (const rule of rules) {
    const { [field]: list, ...condition } = rule.condition;
    if (!list || blockers.some(key => condition[key])) {
      out.push(rule);
      continue;
    }
    const key = ruleKey({ ...rule, condition });
    if (!groups.has(key)) groups.set(key, { ...rule, condition: { ...condition, [field]: [] } });
    const target = groups.get(key).condition[field];
    for (const item of list) target.push(item);
  }
  for (const rule of groups.values()) {
    const list = rule.condition[field];
    rule.condition[field] = DOMAIN_FIELDS.includes(field) ? pruneHosts(list) : [...new Set(list)].sort();
    out.push(rule);
  }
  return out;
}

const unique = rules => [...new Map(rules.map(rule => [ruleKey(rule), rule])).values()];

export function mergeRules(rules) {
  let list = unique(rules);
  list = mergeBy(list, "resourceTypes");
  list = mergeBy(list, "requestMethods");
  list = mergeBy(list, "initiatorDomains", ["excludedInitiatorDomains"]);
  list = mergeBy(list, "requestDomains", ["excludedRequestDomains"]);
  list = mergeBy(list, "resourceTypes");
  return unique(list);
}

function popupEntry({ condition }) {
  const entry = {};
  if (condition.requestDomains) entry.hosts = condition.requestDomains;
  if (condition.regexFilter) entry.regex = condition.regexFilter;
  else if (condition.urlFilter) entry.regex = patternToRegex(condition.urlFilter);
  if (condition.isUrlFilterCaseSensitive) entry.exact = true;
  if (condition.initiatorDomains) entry.from = condition.initiatorDomains;
  if (condition.excludedInitiatorDomains) entry.notFrom = condition.excludedInitiatorDomains;
  if (condition.excludedRequestDomains) entry.not = condition.excludedRequestDomains;
  if (condition.domainType) entry.party = condition.domainType;
  return entry;
}

function popupSet(popups) {
  const out = { block: { hosts: [], rules: [] }, allow: { hosts: [], rules: [] } };
  for (const popup of popups) {
    const entry = popupEntry(popup);
    const target = out[popup.type];
    const keys = Object.keys(entry);
    if (keys.length === 1 && entry.hosts) target.hosts.push(...entry.hosts);
    else if (keys.length) target.rules.push(entry);
  }
  out.block.hosts = pruneHosts(out.block.hosts);
  out.allow.hosts = pruneHosts(out.allow.hosts);
  return out;
}

export function buildNetwork(source) {
  const out = { network: [], popups: [], pages: [], hosts: [] };
  let rejected = 0;
  for (const rule of source) {
    if (rule._error || !ACTIONS.has(rule.action?.type)) {
      rejected++;
      continue;
    }
    split(clean(rule), out);
  }
  const merged = mergeRules(out.network).sort((a, b) => size(b) - size(a) || (ruleKey(a) < ruleKey(b) ? -1 : 1));
  const numbered = list => list.map((rule, index) => ({ id: index + 1, ...stable(rule) }));
  return {
    rules: numbered(merged.filter(rule => !rule.condition.regexFilter)),
    regex: numbered(merged.filter(rule => rule.condition.regexFilter)),
    popups: popupSet(out.popups),
    pages: pruneHosts(out.pages),
    hosts: pruneHosts(out.hosts),
    rejected,
  };
}

const size = rule => (rule.condition.requestDomains?.length ?? 0) + (rule.condition.initiatorDomains?.length ?? 0);
