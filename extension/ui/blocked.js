import { ask, say, translate } from "./shared.js";

const address = location.hash.slice(1);
let host = "";
try {
  const { protocol, hostname } = new URL(address);
  if (protocol === "http:" || protocol === "https:") host = hostname;
} catch {}

translate();
document.title = say("blockedTitle");
document.getElementById("text").textContent = say("blockedText", host);
document.getElementById("open").hidden = !host;

document.getElementById("back").addEventListener("click", async () => {
  if (history.length > 2) {
    history.go(-1);
    return;
  }
  if (chrome.webview) {
    chrome.webview.postMessage({ crystalShield: "leave" });
    return;
  }
  const tab = await chrome.tabs.getCurrent();
  chrome.tabs.update(tab.id, { url: "chrome://newtab/" });
});

document.getElementById("open").addEventListener("click", async () => {
  await ask({ kind: "open", host });
  location.replace(address);
});
