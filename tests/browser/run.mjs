import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { build } from "../../build/build.mjs";
import { launch, pause, until } from "./launch.mjs";
import { LISTS, NEWER } from "./lists.mjs";
import { serve } from "./server.mjs";

const only = process.argv.slice(2).join(" ");
const folder = await fs.mkdtemp(path.join(os.tmpdir(), "crystal-build-"));
const server = await serve();
const extra = await fs.readFile(new URL("../../build/crystal.txt", import.meta.url), "utf8");
const first = await build({ lists: LISTS, extra, dist: path.join(folder, "first"), version: "1.0.0", now: new Date("2026-01-01T00:00:00Z") });
const second = await build({ lists: NEWER, extra, dist: path.join(folder, "second"), version: "1.1.0", now: new Date("2026-02-01T00:00:00Z") });
const browser = await launch({ extension: first.out, server });
const { context, worker, id } = browser;
const own = `chrome-extension://${id}`;
const notes = [];
worker.on("console", message => { if (message.type() !== "log") notes.push(message.text()); });

const tests = [];
const test = (name, work) => tests.push({ name, work });

const html = (body, head = "") => `<!doctype html><html><head><meta charset="utf-8">${head}</head><body>${body}</body></html>`;
const hidden = (page, selector) => page.evaluate(text => {
  const element = document.querySelector(text);
  return element ? getComputedStyle(element).display === "none" : null;
}, selector);
const vanished = (page, selector) => until(async () => await hidden(page, selector) === true, `${selector} скрыт`);

async function open(address, body, head) {
  if (body !== undefined) server.page(new URL(address).host + new URL(address).pathname, html(body, head));
  const page = await context.newPage();
  await page.goto(address);
  return page;
}

async function ownPage(name) {
  const page = await context.newPage();
  await page.goto(`${own}/ui/${name}`);
  return page;
}

async function tell(message) {
  const page = await ownPage("options.html");
  const answer = await page.evaluate(text => chrome.runtime.sendMessage(text), message);
  await page.close();
  return answer;
}

test("сеть: рекламные адреса не запрашиваются, остальные работают", async () => {
  server.forget();
  const page = await open("http://news.test/network", `
    <script src="http://ads.test/a.js"></script>
    <script src="http://ads.test/allowed.js"></script>
    <script src="http://sub.tracker.test/t.js"></script>
    <script src="http://metrics.test/m.js"></script>
    <script src="http://cdn.test/123456.js"></script>
    <script src="http://cdn.test/library.js"></script>
    <script src="http://important.test/i.js"></script>
    <img src="http://cdn.test/banner-ad-1.png">
    <img src="http://cdn.test/photo.png">
    <iframe src="http://ads.test/frame.html"></iframe>`);
  await page.waitForLoadState();
  const loaded = await page.evaluate(() => self.loaded);
  assert.deepEqual(loaded, ["ads.test/allowed.js", "cdn.test/library.js"]);
  assert.ok(server.asked("cdn.test/photo.png"));
  for (const address of ["ads.test/a.js", "ads.test/frame", "tracker.test", "metrics.test", "cdn.test/123456", "important.test", "banner-ad"]) assert.ok(!server.asked(address), address);
  await page.close();
});

test("сеть: свой сайт из списка открывается как страница", async () => {
  const page = await open("http://tracker.test/", "<p>сайт</p><script src=\"/own.js\"></script>");
  assert.deepEqual(await page.evaluate(() => self.loaded), ["tracker.test/own.js"]);
  await page.close();
});

test("сеть: подмена скрипта пустышкой", async () => {
  server.forget();
  const page = await open("http://news.test/redirect", `<script>self.fine = 0; self.broken = 0;</script><script src="http://cdn.test/pixel.js" onload="fine++" onerror="broken++"></script>`);
  await page.waitForLoadState();
  assert.deepEqual(await page.evaluate(() => [fine, broken, self.loaded]), [1, 0, undefined]);
  assert.ok(!server.asked("pixel.js"));
  await page.close();
});

test("сеть: метки слежки убираются из адреса", async () => {
  const page = await open("http://shop.test/goods?id=5&utm_source=mail", undefined);
  assert.equal(page.url(), "http://shop.test/goods?id=5");
  await page.close();
});

test("сеть: дополнительная политика безопасности", async () => {
  const page = await open("http://strict.test/", `<script>self.inline = true;</script><script src="/own.js"></script>`);
  assert.deepEqual(await page.evaluate(() => [self.inline, self.loaded]), [undefined, ["strict.test/own.js"]]);
  await page.close();
});

test("вид: общие правила, в том числе для добавленного позже", async () => {
  const page = await open("http://news.test/look", `<div class="ad-box">1</div><div data-ad="1">2</div><div id="ad-top">3</div><div class="reklama">4</div><p class="text">5</p><div class="cookie-wall">6</div>`);
  for (const selector of [".ad-box", "[data-ad]", "#ad-top", ".reklama"]) await vanished(page, selector);
  assert.equal(await hidden(page, ".text"), false);
  assert.equal(await hidden(page, ".cookie-wall"), false);
  await page.evaluate(() => {
    const late = document.createElement("div");
    late.innerHTML = "<span class=\"ad-box-late\">позже</span>";
    document.body.append(late);
  });
  await vanished(page, ".ad-box-late");
  await page.evaluate(() => { document.querySelector(".text").className = "ad-box text"; });
  await vanished(page, ".text");
  await page.close();
});

test("вид: исключения", async () => {
  const quiet = await open("http://quiet.test/", `<div class="ad-box">1</div><div id="ad-top">2</div>`);
  await vanished(quiet, "#ad-top");
  assert.equal(await hidden(quiet, ".ad-box"), false);
  await quiet.close();
  const none = await open("http://nohide.test/", `<div class="ad-box">1</div><div data-ad>2</div><div class="still">3</div>`);
  await vanished(none, ".still");
  assert.equal(await hidden(none, ".ad-box"), false);
  assert.equal(await hidden(none, "[data-ad]"), false);
  await none.close();
});

const SHOP = `
  <style>body { overflow: hidden } .css { position: fixed }</style>
  <div class="promo">1</div><div class="promo-entity">2</div>
  <div class="card" id="c1"><b class="sponsored">x</b></div><div class="card" id="c2">y</div>
  <div class="item" id="i1">Реклама 18+</div><div class="item" id="i2">Статья</div>
  <div id="outer"><div><span class="deep-mark">z</span></div></div>
  <div class="gone">нет</div><div class="attr" onclick="1">a</div><div class="cls locked">b</div>
  <div class="only-here">c</div><div class="css">d</div><div class="static-css">e</div><div class="elsewhere">f</div>`;

test("вид: правила сайта и сложные селекторы", async () => {
  const page = await open("http://shop.test/", SHOP);
  for (const selector of [".promo", ".promo-entity", "#c1", "#i1", "#outer", ".css"]) await vanished(page, selector);
  for (const selector of ["#c2", "#i2", ".only-here", ".static-css", ".elsewhere"]) assert.equal(await hidden(page, selector), false, selector);
  await until(() => page.evaluate(() => !document.querySelector(".gone") && !document.querySelector(".attr").hasAttribute("onclick") && !document.querySelector(".locked")), "удаление элементов и классов");
  assert.equal(await page.evaluate(() => getComputedStyle(document.body).overflow), "auto");
  await page.evaluate(() => { document.querySelector("#i2").textContent = "Реклама"; });
  await vanished(page, "#i2");
  await page.evaluate(() => { document.querySelector("#i1").textContent = "Новости"; });
  await until(async () => await hidden(page, "#i1") === false, "элемент вернулся");
  await page.close();
  const only = await open("http://shop.test/only/1", SHOP);
  await vanished(only, ".only-here");
  await only.close();
  const entity = await open("http://www.shop.co.uk/", SHOP);
  await vanished(entity, ".promo-entity");
  await vanished(entity, ".elsewhere");
  assert.equal(await hidden(entity, ".promo"), false);
  await entity.close();
});

test("скрипты: значения, ловушки и таймеры", async () => {
  const body = `<body class="lock">`;
  const script = `<script>
    self.seen = { ads: self.adsOn };
    try { self.badAd; self.seen.trap = "прошло"; } catch { self.seen.trap = "остановлено"; }
    setTimeout(function showAd() { self.shown = true; }, 10);
    setTimeout(() => { self.normal = true; }, 10);
  </script>`;
  const page = await open("http://shop.test/scripts", body + script);
  await until(() => page.evaluate(() => self.normal), "обычный таймер");
  assert.deepEqual(await page.evaluate(() => [self.seen, self.shown]), [{ ads: false, trap: "остановлено" }, undefined]);
  await until(() => page.evaluate(() => document.cookie.includes("consent=true")), "cookie от скрипта");
  await until(() => page.evaluate(() => !document.body.classList.contains("lock")), "класс убран");
  await page.close();
  const calm = await open("http://calm.shop.test/scripts", script);
  assert.deepEqual(await calm.evaluate(() => [typeof self.seen.ads, self.seen.trap]), ["undefined", "остановлено"]);
  await calm.close();
});

test("рамки: правила действуют внутри iframe, srcdoc и blob", async () => {
  server.page("frame.test/", html(`<div class="framed">1</div><script>document.body.dataset.flag = String(self.inFrame);</script>`));
  const page = await open("http://news.test/frames", `
    <iframe id="outer" src="http://frame.test/"></iframe>
    <iframe id="inner" srcdoc="<div class='ad-box'>1</div>"></iframe>`);
  await until(() => page.frames().length === 3, "рамки");
  const [, outer, inner] = page.frames();
  await until(async () => await hidden(outer, ".framed") === true, "реклама в чужой рамке");
  assert.equal(await outer.evaluate(() => document.body.dataset.flag), "false");
  await until(async () => await hidden(inner, ".ad-box") === true, "реклама в srcdoc");
  await page.close();
});

const CSP = { "content-security-policy": "default-src 'none'; style-src 'none'; script-src 'none'; require-trusted-types-for 'script'" };

test("строгая защита страницы не мешает скрывать", async () => {
  server.page("guarded.test/", { body: html(`<div class="ad-box">1</div><div class="mine" style="height:80px">2</div>`), headers: CSP });
  const page = await open("http://guarded.test/");
  await vanished(page, ".ad-box");
  await page.close();
});

await worker.evaluate(() => {
  self.tabLog = { made: [], gone: [] };
  chrome.tabs.onCreated.addListener(({ id }) => self.tabLog.made.push(id));
  chrome.tabs.onRemoved.addListener(tabId => self.tabLog.gone.push(tabId));
});

async function openWindow(name, script) {
  const page = await open(`http://news.test/pop-${name}`, `<button onclick="${script}">открыть</button>`);
  await worker.evaluate(() => { self.tabLog.made.length = 0; });
  await page.evaluate(() => document.querySelector("button").click());
  const tabId = await until(() => worker.evaluate(() => self.tabLog.made[0]), `${name}: новая вкладка`);
  return { page, tabId, closed: () => worker.evaluate(tab => self.tabLog.gone.includes(tab), tabId) };
}

const closeTab = tabId => worker.evaluate(tab => chrome.tabs.remove(tab), tabId);

test("всплывающие окна: нужные и своя вкладка остаются", async () => {
  for (const [name, script] of [
    ["allowed", "window.open('http://pop.test/ok/')"],
    ["normal", "window.open('http://fine.test/page')"],
    ["self", "window.open('http://news.test/clean'); location = 'http://pop.test/swap'"],
  ]) {
    const { page, tabId, closed } = await openWindow(name, script);
    await pause(700);
    assert.ok(!await closed(), `${name}: закрыто зря`);
    assert.ok(!page.isClosed(), `${name}: пропала своя вкладка`);
    await closeTab(tabId);
    await page.close();
  }
});

test("опасная страница не открывается, но можно настоять", async () => {
  server.forget();
  const page = await context.newPage();
  await page.goto("http://danger.test/login?a=1#b").catch(() => {});
  await until(() => page.url().includes("/ui/blocked.html"), "предупреждение");
  assert.ok(!server.asked("danger.test"));
  assert.match(await page.textContent("#text"), /danger\.test/);
  server.page("danger.test/login", html("<h1>открыто</h1>"));
  await page.click("#open");
  await until(() => page.url().startsWith("http://danger.test/login"), "переход");
  assert.equal(await page.textContent("h1"), "открыто");
  await page.close();
  const other = await context.newPage();
  await other.goto("http://danger-all.test/").catch(() => {});
  await until(() => other.url().includes("/ui/blocked.html"), "второе предупреждение");
  await other.close();
});

test("защиту можно выключить на сайте и вернуть", async () => {
  await tell({ kind: "site", host: "www.shop.test", on: false });
  server.forget();
  const body = `${SHOP}<script>self.seen = self.adsOn;</script><script src="http://ads.test/a.js"></script><div class="ad-box">1</div>`;
  const page = await open("http://www.shop.test/off", body);
  await pause(500);
  assert.equal(await hidden(page, ".ad-box"), false);
  assert.equal(await hidden(page, ".promo"), false);
  assert.equal(await page.evaluate(() => self.seen), undefined);
  assert.ok(server.asked("ads.test/a.js"));
  await page.close();
  await tell({ kind: "site", host: "shop.test", on: true });
  server.forget();
  const again = await open("http://www.shop.test/off", body);
  await vanished(again, ".promo");
  assert.ok(!server.asked("ads.test/a.js"));
  await again.close();
});

test("главный выключатель", async () => {
  await tell({ kind: "change", patch: { on: false } });
  server.forget();
  const page = await open("http://news.test/all-off", `<div class="ad-box">1</div><script src="http://ads.test/a.js"></script><script src="http://cdn.test/123456.js"></script>`);
  await pause(400);
  assert.equal(await hidden(page, ".ad-box"), false);
  assert.ok(server.asked("ads.test/a.js") && server.asked("cdn.test/123456"));
  await page.close();
  await tell({ kind: "change", patch: { on: true } });
  server.forget();
  const again = await open("http://news.test/all-off");
  await vanished(again, ".ad-box");
  assert.ok(!server.asked("ads.test/a.js") && !server.asked("cdn.test/123456"));
  await again.close();
});

test("дополнительные списки включаются по желанию", async () => {
  await tell({ kind: "change", patch: { lists: { cookies: true, annoyances: true } } });
  const page = await open("http://shop.test/extra", `<div class="cookie-wall">1</div><div class="cookie-own">2</div><div class="newsletter">3</div>`);
  for (const selector of [".cookie-wall", ".cookie-own", ".newsletter"]) await vanished(page, selector);
  await page.close();
  await tell({ kind: "change", patch: { lists: { cookies: false, annoyances: false } } });
  const again = await open("http://shop.test/extra");
  await pause(300);
  assert.equal(await hidden(again, ".cookie-wall"), false);
  await again.close();
});

test("свои правила из настроек", async () => {
  const options = await ownPage("options.html");
  await options.fill("#rules textarea", "! заметка\nmine.test\n@@ads.test\nnews.test##.my-block\n##.everywhere-mine\nplain\n/path-mine/*");
  await options.click("#rules button");
  await until(async () => /6/.test(await options.textContent("#rules .message")), "сообщение об ошибке в строке");
  await options.close();
  server.forget();
  const page = await open("http://news.test/mine", `<div class="my-block">1</div><div class="everywhere-mine">2</div>
    <script src="http://mine.test/a.js"></script><script src="http://ads.test/a.js"></script><script src="http://cdn.test/path-mine/b.js"></script>`);
  await vanished(page, ".my-block");
  await vanished(page, ".everywhere-mine");
  assert.ok(!server.asked("mine.test/a.js") && !server.asked("path-mine") && server.asked("ads.test/a.js"));
  await page.close();
  await tell({ kind: "change", patch: { rules: "", own: [], ownHide: {} } });
});

test("необычные адреса и правила не выключают защиту", async () => {
  await tell({ kind: "change", patch: { off: ["[::1]", "127.0.0.1", "localhost", "xn--e1afmkfd.xn--p1ai"], own: [{ allow: false, filter: "||\u0444^" }, { allow: false, host: "mine.test" }] } });
  server.forget();
  const page = await open("http://shop.test/odd", `${SHOP}<script>self.seen = self.adsOn;</script><script src="http://ads.test/a.js"></script><script src="http://mine.test/a.js"></script>`);
  await vanished(page, ".promo");
  assert.equal(await page.evaluate(() => self.seen), false);
  assert.ok(!server.asked("ads.test/a.js") && !server.asked("mine.test/a.js"));
  await page.close();
  await tell({ kind: "change", patch: { off: [], own: [] } });
});

async function pick(page) {
  await page.bringToFront();
  const tabId = await worker.evaluate(async url => (await chrome.tabs.query({})).find(tab => tab.url === url)?.id, page.url());
  await tell({ kind: "pick", tabId });
  await page.bringToFront();
}

test("выбор элемента мышью, даже на странице со строгой защитой", async () => {
  for (const host of ["news.test", "guarded.test"]) {
    const body = html(`<main style="padding:40px"><section><div class="unwanted" style="width:300px;height:100px;background:#ccc">мешает</div></section><p>текст</p></main>`);
    server.page(`${host}/pick`, host === "guarded.test" ? { body, headers: { ...CSP, "content-security-policy": CSP["content-security-policy"].replace("style-src 'none'", "style-src 'unsafe-inline'") } } : body);
    const page = await open(`http://${host}/pick`);
    await pick(page);
    await pause(300);
    await page.mouse.move(150, 90);
    await page.mouse.click(150, 90);
    await pause(200);
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await vanished(page, ".unwanted");
    assert.equal(await hidden(page, "p"), false);
    await page.reload();
    await vanished(page, ".unwanted");
    await page.close();
  }
  const { settings } = await tell({ kind: "everything" });
  assert.deepEqual(settings.hidden, { "news.test": [".unwanted"].map(name => `div${name}`), "guarded.test": ["div.unwanted"] });
  await tell({ kind: "change", patch: { hidden: {} } });
});

test("правый клик предлагает точный адрес, а не весь тег", async () => {
  const page = await open("http://news.test/menu", `<b>важно</b><aside class="offer"><b>купи</b></aside><div><i>x</i></div>`);
  for (const [target, expected] of [["aside b", "aside.offer > b:nth-of-type(1)"], ["i", "body > div:nth-of-type(1) > i:nth-of-type(1)"]]) {
    await page.click(target, { button: "right" });
    await worker.evaluate(async url => {
      const tab = (await chrome.tabs.query({})).find(other => other.url === url);
      chrome.contextMenus.onClicked.dispatch({ menuItemId: "pick", frameId: 0 }, tab);
    }, page.url());
    await pause(300);
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await vanished(page, target);
    const { settings } = await tell({ kind: "everything" });
    assert.equal(settings.hidden["news.test"].at(-1), expected);
  }
  assert.equal(await hidden(page, "body > b"), false);
  await page.close();
  await tell({ kind: "change", patch: { hidden: {} } });
});

test("счётчик заблокированного", async () => {
  const page = await open("http://news.test/count", `<script src="http://ads.test/1.js"></script><script src="http://ads.test/2.js"></script><script src="http://metrics.test/3.js"></script>`);
  await page.waitForLoadState();
  const tabId = await worker.evaluate(async url => (await chrome.tabs.query({})).find(tab => tab.url === url)?.id, page.url());
  const status = await until(async () => {
    const value = await tell({ kind: "status", tabId, url: page.url() });
    return value.count === 3 && value;
  }, "три блокировки");
  assert.deepEqual(status.hosts, [["ads.test", 2], ["metrics.test", 1]]);
  assert.equal(status.host, "news.test");
  assert.equal(await until(() => worker.evaluate(tab => chrome.action.getBadgeText({ tabId: tab }), tabId), "число на значке"), "3");
  await page.close();
});

test("внутри Crystal: счётчик и вопросы об окнах идут браузеру, его страницы не трогаются", async () => {
  await tell({ kind: "change", patch: { crystal: "k-test" } });
  const page = await open("http://news.test/crystal", `<script src="http://ads.test/1.js"></script><script src="http://ads.test/2.js"></script>`,
    `<script>self.said = []; document.addEventListener("k-test", event => self.said.push(JSON.parse(event.detail)));</script>`);
  await until(() => page.evaluate(() => self.said.some(({ count }) => count === 2)), "счётчик");
  await page.evaluate(() => {
    for (const [popup, url] of [[1, "http://pop.test/x"], [2, "http://fine.test/"]]) document.dispatchEvent(new CustomEvent("k-test?", { detail: JSON.stringify({ popup, url }) }));
  });
  await until(() => page.evaluate(() => self.said.filter(({ popup }) => popup).length === 2), "ответы");
  assert.deepEqual(await page.evaluate(() => self.said.filter(({ popup }) => popup).sort((a, b) => a.popup - b.popup)), [{ popup: 1, ad: true }, { popup: 2, ad: false }]);
  await page.close();
  server.forget();
  const own = await open("http://crystal.localhost/", `<div class="ad-box">1</div><script src="http://ads.test/a.js"></script>`);
  await pause(500);
  assert.equal(await hidden(own, ".ad-box"), false);
  assert.ok(server.asked("ads.test/a.js"));
  await own.close();
  const options = await ownPage("options.html");
  assert.match(await options.textContent("#general"), /встроен в этот браузер/);
  assert.equal(await options.isVisible("#sites"), false);
  await options.close();
  await tell({ kind: "change", patch: { crystal: "" } });
});

test("YouTube: реклама не запрашивается и не попадает в плеер", async () => {
  server.forget();
  server.page("www.youtube.com/watch", html(`<div id="movie_player" class="html5-video-player"><video></video></div><script>
    const player = document.getElementById("movie_player");
    self.loads = [];
    player.loadVideoById = (id, start) => loads.push([id, start]);
    var ytInitialPlayerResponse = { videoDetails: { videoId: "abc", lengthSeconds: "100" }, adSlots: [{}], adPlacements: [{}], playerAds: [{}] };
    self.parts = Object.keys(ytInitialPlayerResponse);
    const context = { client: { clientName: "WEB" } };
    const playbackContext = { contentPlaybackContext: { lactMilliseconds: "12" } };
    self.sent = JSON.parse(JSON.stringify({ context, videoId: "abc", playbackContext }));
    self.nested = JSON.parse(JSON.stringify({ context, playerRequest: { videoId: "abc", playbackContext } }));
    self.other = JSON.parse(JSON.stringify({ lactMilliseconds: "12" }));
    fetch("/youtubei/v1/player/ad_break", { method: "POST" }).then(() => { self.midroll = "прошёл"; }, () => { self.midroll = "остановлен"; });
    fetch("/youtubei/v1/player", { method: "POST" }).then(() => { self.main = "прошёл"; }, () => { self.main = "остановлен"; });
  </script>`));
  const page = await context.newPage();
  await page.goto("https://www.youtube.com/watch?v=abc&t=1m5s");
  await until(() => page.evaluate(() => self.midroll && self.main && loads.length), "запросы плеера");
  const seen = await page.evaluate(() => ({ parts, loads, midroll, main, other, a: sent.playbackContext.contentPlaybackContext.lactMilliseconds, b: nested.playerRequest.playbackContext.contentPlaybackContext.lactMilliseconds }));
  assert.deepEqual(seen.parts, ["videoDetails"]);
  assert.deepEqual(seen.loads, [["abc", 65]]);
  assert.equal(seen.midroll, "остановлен");
  assert.equal(seen.main, "прошёл");
  assert.ok(Number(seen.a) >= 7_200_000 && seen.a === seen.b);
  assert.deepEqual(seen.other, { lactMilliseconds: "12" });
  assert.ok(!server.asked("ad_break"));
  await page.close();
});

test("обновление фильтров без переустановки", async () => {
  server.page("feed.test/*", async url => fs.readFile(path.join(second.feed, url.pathname)));
  await worker.evaluate(() => chrome.storage.local.set({ feed: ["http://feed.test/"] }));
  const options = await ownPage("options.html");
  await options.click("#update");
  await until(async () => /Обновлены/.test(await options.textContent("#checked")), "обновление", 30_000);
  assert.match(await options.textContent("#updated"), /1 февраля/);
  await options.close();
  server.forget();
  const page = await open("http://shop.test/fresh", `<div class="fresh-box">1</div><div class="fresh-promo">2</div><div class="fresh-item">Новая</div><div class="promo">3</div>
    <script src="http://fresh.test/a.js"></script><script src="http://cdn.test/fresh1.js"></script><script src="http://cdn.test/123456.js"></script><script src="http://tracker.test/b.js"></script><script src="http://ads.test/a.js"></script>`);
  for (const selector of [".fresh-box", ".fresh-promo", ".fresh-item"]) await vanished(page, selector);
  assert.equal(await hidden(page, ".promo"), false);
  assert.ok(server.asked("tracker.test/b.js"));
  for (const address of ["fresh.test/a.js", "fresh1.js", "123456.js", "ads.test/a.js"]) assert.ok(!server.asked(address), address);
  await until(() => page.evaluate(() => localStorage.getItem("freshKey") === "true"), "новый скрипт для сайта");
  await page.close();
  const danger = await context.newPage();
  await danger.goto("http://fresh-danger.test/").catch(() => {});
  await until(() => danger.url().includes("/ui/blocked.html"), "новый опасный сайт");
  await danger.close();
  assert.equal((await tell({ kind: "status", tabId: -1, url: "" })).latest, "1.1.0");
});

test("испорченное обновление не ломает защиту", async () => {
  const feed = JSON.parse(await fs.readFile(path.join(second.feed, "feed.json"), "utf8"));
  server.page("broken.test/*", async url => (url.pathname === "/feed.json" ? JSON.stringify({ ...feed, stamp: "2026-03-01T00:00:00Z" }) : "[]"));
  await worker.evaluate(() => chrome.storage.local.set({ feed: ["http://broken.test/"] }));
  assert.deepEqual(await tell({ kind: "update" }), { state: "failed" });
  server.forget();
  const page = await open("http://shop.test/fresh");
  await vanished(page, ".fresh-box");
  assert.ok(!server.asked("ads.test/a.js") && !server.asked("fresh.test/a.js"));
  await page.close();
});

let failed = 0;
for (const { name, work } of tests) {
  if (only && !name.includes(only)) continue;
  const started = Date.now();
  notes.length = 0;
  try {
    await Promise.race([work(), pause(40_000).then(() => { throw new Error("проверка зависла"); })]);
    console.log(`да   ${name} (${Date.now() - started} мс)`);
  } catch (error) {
    failed++;
    console.log(`НЕТ  ${name}\n     ${String(error.stack ?? error).split("\n").slice(0, 6).join("\n     ")}`);
    if (notes.length) console.log(`     расширение: ${notes.join("; ")}`);
    for (const page of context.pages().slice(1)) await page.close().catch(() => {});
  }
}
await browser.close();
server.close();
await fs.rm(folder, { recursive: true, force: true });
console.log(failed ? `\nНе прошло: ${failed}` : "\nВсё прошло");
process.exit(failed ? 1 : 0);
