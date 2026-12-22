import { activeLists } from "./store.js";

const YOUTUBE = ["*://*.youtube.com/*", "*://*.youtube-nocookie.com/*", "*://*.youtubekids.com/*"];
const ALL = { allFrames: true, matchOriginAsFallback: true, runAt: "document_start", world: "MAIN" };

export const sitePatterns = hosts => hosts.map(host => `*://*.${host}/*`);

export async function applyScripts(current, available) {
  const scripts = [];
  const lists = activeLists(current);
  const excludeMatches = sitePatterns(current.off);
  const files = lists.filter(id => available.includes(id)).map(id => `scripts/main-${id}.js`);
  if (files.length) {
    scripts.push({ id: "sites", matches: ["<all_urls>"], js: ["scripts/main-library.js", ...files, "scripts/main-run.js"], ...ALL });
  }
  if (lists.includes("ads")) {
    scripts.push({ id: "youtube", matches: YOUTUBE, js: ["content/youtube.js"], ...ALL });
  }
  for (const script of scripts) if (excludeMatches.length) script.excludeMatches = excludeMatches;
  await chrome.scripting.unregisterContentScripts().catch(() => {});
  if (scripts.length) await chrome.scripting.registerContentScripts(scripts);
}
