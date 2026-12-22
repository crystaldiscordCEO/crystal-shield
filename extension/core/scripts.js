import { activeLists } from "./store.js";
import { BROWSER_PAGES } from "./host.js";

const YOUTUBE = ["*://*.youtube.com/*", "*://*.youtube-nocookie.com/*", "*://*.youtubekids.com/*"];
const ALL = { allFrames: true, matchOriginAsFallback: true, runAt: "document_start", world: "MAIN" };

export const sitePatterns = hosts => hosts.filter(host => !host.includes(":")).map(host => `*://*.${host}/*`);

const essence = scripts => JSON.stringify(scripts
  .map(({ id, js, matches, excludeMatches = [] }) => [id, js, [...matches].sort(), [...excludeMatches].sort()])
  .sort(([a], [b]) => (a < b ? -1 : 1)));

export async function applyScripts(current, available) {
  const scripts = [];
  const lists = activeLists(current);
  const excludeMatches = sitePatterns([BROWSER_PAGES, ...current.off]);
  const files = lists.filter(id => available.includes(id)).map(id => `scripts/main-${id}.js`);
  if (files.length) {
    scripts.push({ id: "sites", matches: ["<all_urls>"], js: ["scripts/main-library.js", ...files, "scripts/main-run.js"], ...ALL });
  }
  if (lists.includes("ads")) {
    scripts.push({ id: "youtube", matches: YOUTUBE, js: ["content/youtube.js"], ...ALL });
  }
  for (const script of scripts) script.excludeMatches = excludeMatches;
  const present = await chrome.scripting.getRegisteredContentScripts();
  if (essence(present) === essence(scripts)) return;
  if (present.length) await chrome.scripting.unregisterContentScripts({ ids: present.map(({ id }) => id) });
  if (scripts.length) await chrome.scripting.registerContentScripts(scripts);
}
