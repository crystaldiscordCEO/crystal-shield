import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { chromium } from "playwright-core";
import { build } from "../../build/build.mjs";
import { pause, until } from "./launch.mjs";
import { LISTS } from "./lists.mjs";
import { serve } from "./server.mjs";

const folder = await fs.mkdtemp(path.join(os.tmpdir(), "crystal-sleep-"));
const server = await serve();
server.page("shop.test/", `<!doctype html><meta charset="utf-8"><div class="promo">1</div><div class="ad-box">2</div><div class="item">Реклама</div><script>self.seen = self.adsOn;</script><script src="http://ads.test/a.js"></script>`);
server.page("hop.test/", `<!doctype html><script>location.replace("http://pop.test/hop")</script>`);
server.page("news.test/", `<!doctype html><meta charset="utf-8">
  <button id="direct" onclick="window.open('http://pop.test/x')">1</button>
  <button id="third" onclick="window.open('http://under.test/y')">2</button>
  <button id="bounce" onclick="window.open('http://hop.test/')">3</button>
  <button id="late" onclick="w = window.open('about:blank'); setTimeout(() => w.location = 'http://pop.test/late', 100)">4</button>`);
const { out } = await build({ lists: LISTS, dist: folder, version: "1.0.0" });

const chrome = spawn(process.env.CHROME ?? chromium.executablePath(), [
  "--headless=new", "--no-sandbox", "--no-proxy-server", "--no-first-run", "--disable-popup-blocking", "--remote-debugging-port=0",
  `--user-data-dir=${path.join(folder, "profile")}`, `--disable-extensions-except=${out}`, `--load-extension=${out}`,
  `--host-resolver-rules=MAP *:80 127.0.0.1:${server.port}, MAP *:443 127.0.0.1:${server.securePort}`, "about:blank",
], { stdio: "ignore" });

const port = await until(() => fs.readFile(path.join(folder, "profile/DevToolsActivePort"), "utf8").then(text => text.split("\n")[0]).catch(() => null), "порт браузера", 30_000);
const targets = async () => (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const awake = async () => (await targets()).some(({ type }) => type === "service_worker");

const page = await until(async () => (await targets()).find(({ type }) => type === "page"), "вкладка");
const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise(resolve => { socket.onopen = resolve; });
const waiting = new Map();
socket.onmessage = ({ data }) => {
  const { id, result } = JSON.parse(data);
  waiting.get(id)?.(result);
};
const send = (method, params = {}) => new Promise(resolve => {
  const id = waiting.size + 1;
  waiting.set(id, resolve);
  socket.send(JSON.stringify({ id, method, params }));
});
const read = async expression => (await send("Runtime.evaluate", { expression, returnByValue: true })).result.value;

async function visit(name) {
  await send("Page.navigate", { url: "http://shop.test/" });
  await until(() => read(`document.querySelectorAll("div").length === 3 && [...document.querySelectorAll("div")].every(element => getComputedStyle(element).display === "none")`), `${name}: реклама скрыта`);
  assert.equal(await read("self.seen"), false, `${name}: скрипты`);
  assert.ok(!server.asked("ads.test"), `${name}: сеть`);
  console.log(`да   ${name}`);
}

async function popups(rounds) {
  await send("Page.navigate", { url: "http://news.test/" });
  await until(() => read(`document.querySelectorAll("button").length === 4`), "страница с окнами");
  for (let round = 0; round < rounds; round++) {
    for (const name of ["direct", "third", "bounce", "late"]) {
      const before = server.hits.length;
      await read(`document.getElementById("${name}").click()`);
      await until(() => server.hits.length > before || name !== "bounce", `${name}: окно открылось`);
      await pause(name === "late" ? 400 : 150);
      await until(async () => (await targets()).filter(({ type }) => type === "page").length === 1, `${name}: рекламное окно закрыто`);
      assert.equal(await Promise.race([read("1 + 1"), pause(5000)]), 2, `${name}: страница отвечает`);
    }
  }
  console.log(`да   рекламные окна закрыты, страница живая (${rounds * 4} окон)`);
}

let failed = false;
try {
  await until(awake, "запуск расширения", 30_000);
  await pause(4000);
  await visit("первый заход");
  await popups(6);
  await until(async () => !await awake(), "сон фонового скрипта", 90_000);
  await visit("заход, пока фоновый скрипт спит");
} catch (error) {
  failed = true;
  console.log(`НЕТ  ${error.message}`);
}
socket.close();
chrome.kill();
server.close();
await pause(500);
await fs.rm(folder, { recursive: true, force: true, maxRetries: 5 });
process.exit(failed ? 1 : 0);
