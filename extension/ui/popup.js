import { ask, day, make, number, say, translate } from "./shared.js";

const TILES = 300;
const PLACEHOLDERS = 150;
const SHOWN = 4;
const RELEASES = "https://github.com/crystaldiscordCEO/crystal-shield/releases/latest";

const byId = id => document.getElementById(id);
const wall = byId("wall");
const toggle = byId("switch");
let tab;
let status;

function drawWall({ count, hosts, on, site }) {
  const tiles = [];
  for (const [host, amount] of hosts) {
    for (let index = 0; index < amount && tiles.length < TILES; index++) {
      const tile = make("i", { style: `animation-delay:${Math.min(tiles.length * 2, 260)}ms` });
      tile.dataset.host = host;
      tiles.push(tile);
    }
  }
  wall.className = !count ? "empty" : on && site ? "" : "off";
  wall.replaceChildren(...(tiles.length ? tiles : Array.from({ length: PLACEHOLDERS }, () => make("i"))));
}

function point(host) {
  wall.classList.toggle("pointed", Boolean(host));
  for (const tile of wall.children) tile.classList.toggle("pointed", tile.dataset.host === host);
}

function drawHosts({ hosts }) {
  const rows = hosts.slice(0, SHOWN).map(([host, amount]) => {
    const row = make("li", {}, make("span", { textContent: host, title: host }), make("b", { textContent: number(amount) }));
    row.addEventListener("mouseenter", () => point(host));
    row.addEventListener("mouseleave", () => point(""));
    return row;
  });
  const rest = hosts.slice(SHOWN).reduce((sum, [, amount]) => sum + amount, 0);
  if (rest) rows.push(make("li", { className: "rest" }, make("span", { textContent: say("andMore", number(rest)) })));
  byId("hosts").replaceChildren(...rows);
}

function draw() {
  const { on, host, site, count, total, since, filters, latest } = status;
  byId("host").textContent = host || "Crystal Shield";
  byId("count").replaceChildren(...(count ? [make("b", { textContent: number(count) }), say("onPage")] : [host ? say("nothingYet") : say("noSite")]));
  toggle.disabled = !host && on;
  toggle.setAttribute("aria-checked", String(on && (site || !host)));
  toggle.firstElementChild.textContent = say(!on ? "protectionPaused" : site || !host ? "protectionOn" : "protectionOff");
  byId("pick").hidden = !host || !on || !site;
  byId("total").textContent = total ? say("totalSince", number(total), day(since)) : "";
  byId("fresh").replaceChildren(latest
    ? make("a", { href: RELEASES, target: "_blank", textContent: `${say("newVersion", latest)}. ${say("download")}` })
    : say("filtersFrom", day(filters)));
  drawWall(status);
  drawHosts(status);
}

async function refresh() {
  status = await ask({ kind: "status", tabId: tab.id, url: tab.url ?? "" });
  if (status) draw();
}

toggle.addEventListener("click", async () => {
  toggle.disabled = true;
  if (!status.on) await ask({ kind: "change", patch: { on: true } });
  else await ask({ kind: "site", host: status.host, on: !status.site });
  await refresh();
  byId("again").hidden = !status.host;
});

byId("again").querySelector("button").addEventListener("click", async () => {
  await chrome.tabs.reload(tab.id);
  close();
});

byId("pick").addEventListener("click", async () => {
  await ask({ kind: "pick", tabId: tab.id });
  close();
});

byId("settings").addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
  close();
});

translate();
[tab] = await chrome.tabs.query({ active: true, currentWindow: true });
await refresh();
setInterval(async () => {
  const before = status.count;
  const next = await ask({ kind: "status", tabId: tab.id, url: tab.url ?? "" });
  if (next && next.count !== before) { status = next; draw(); }
}, 1000);
