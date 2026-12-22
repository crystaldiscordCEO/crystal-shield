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
const { out } = await build({ lists: LISTS, dist: folder, version: "1.0.0" });

const chrome = spawn(process.env.CHROME ?? chromium.executablePath(), [
  "--headless=new", "--no-sandbox", "--no-proxy-server", "--no-first-run", "--remote-debugging-port=0",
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

let failed = false;
try {
  await until(awake, "запуск расширения", 30_000);
  await pause(4000);
  await visit("первый заход");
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
