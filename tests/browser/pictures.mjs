import { fileURLToPath } from "node:url";
import { launch, pause } from "./launch.mjs";
import { serve } from "./server.mjs";

const EXTENSION = fileURLToPath(new URL("../../dist/crystal-shield", import.meta.url));
const folder = process.argv[2] ?? "/tmp";
const language = process.argv[3] ?? "ru";

const ADS = [
  ["mc.yandex.ru", 21], ["an.yandex.ru", 17], ["googleads.g.doubleclick.net", 14], ["pagead2.googlesyndication.com", 9],
  ["static.criteo.net", 8], ["cdn.taboola.com", 7], ["top-fwz1.mail.ru", 5], ["jsc.mgid.com", 4], ["ad.mail.ru", 3],
];
const server = await serve();
const images = ADS.flatMap(([host, amount]) => Array.from({ length: amount }, (_, index) => `<img src="https://${host}/x${index}.gif">`));
server.page("novosti.test/", `<!doctype html><meta charset="utf-8"><title>Новости</title><h1>Новости</h1>${images.join("")}`);
server.page("empty.test/", `<!doctype html><title>Пусто</title><p>текст`);

const { context, worker, id, close } = await launch({ extension: EXTENSION, server, language, scale: 2 });
await worker.evaluate(() => chrome.storage.local.set({ stats: { total: 18432, since: Date.parse("2026-12-01") } }));

async function visit(address) {
  const page = await context.newPage();
  await page.goto(address);
  await pause(900);
  return worker.evaluate(async url => (await chrome.tabs.query({})).find(tab => tab.url === url), page.url());
}

async function shoot(name, scheme, tab, act) {
  const page = await context.newPage();
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
  await page.setViewportSize({ width: 340, height: 420 });
  await page.addInitScript(given => {
    chrome.tabs.query = async () => [given];
    window.close = () => {};
  }, tab);
  await page.goto(`chrome-extension://${id}/ui/popup.html`);
  await pause(500);
  await act?.(page);
  const height = await page.evaluate(() => Math.ceil(document.body.getBoundingClientRect().height));
  await page.setViewportSize({ width: 340, height });
  await page.screenshot({ path: `${folder}/${name}.png` });
  await page.close();
}

const busy = await visit("https://novosti.test/");
const empty = await visit("https://empty.test/");
await shoot("popup-light", "light", busy);
await shoot("popup-dark", "dark", busy);
await shoot("popup-empty", "light", empty);
await shoot("popup-browser", "light", { id: 1, url: "chrome://settings/" });
await shoot("popup-off", "light", busy, async page => {
  await page.click("#switch");
  await pause(700);
});
const page = await context.newPage();
for (const scheme of ["light", "dark"]) {
  await page.emulateMedia({ colorScheme: scheme });
  await page.setViewportSize({ width: 1100, height: 900 });
  await page.goto(`chrome-extension://${id}/ui/options.html`);
  await pause(400);
  await page.screenshot({ path: `${folder}/options-${scheme}.png`, fullPage: true });
}
await page.goto(`chrome-extension://${id}/ui/blocked.html#https://secure-privat24.example/login`);
await pause(300);
await page.screenshot({ path: `${folder}/blocked.png` });
await close();
server.close();
process.exit(0);
