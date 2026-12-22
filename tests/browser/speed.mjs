import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { launch, pause } from "./launch.mjs";
import { serve } from "./server.mjs";

const EXTENSION = fileURLToPath(new URL("../../dist/crystal-shield", import.meta.url));
const WARMUP = 8;
const ROUNDS = 30;
const TABS = 8;

const word = seed => `c${((seed * 2654435761) >>> 0).toString(36)}`;
const blocks = Array.from({ length: 2500 }, (_, index) => `<div class="${word(index % 300)} ${word(index % 37 + 9000)}"${index % 10 ? "" : ` id="i${index}"`}><p class="${word(index % 90)}">Текст ${index}</p></div>`).join("");
const parts = Array.from({ length: 12 }, (_, index) => `<script src="/part${index}.js"></script><img src="/photo${index}.png" width="40" height="40">`).join("");
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Новости</title></head><body>
  <div id="AD_300" style="height:90px;background:#ccc">реклама</div>
  <script>
    const ad = document.getElementById("AD_300");
    const look = () => { if (getComputedStyle(ad).display === "none") self.hiddenAt = performance.now(); else requestAnimationFrame(look); };
    look();
  </script>${parts}${blocks}
  <iframe src="/frame.html"></iframe>
  </body></html>`;

const middle = list => [...list].sort((a, b) => a - b)[list.length >> 1];

async function memory(profile) {
  let total = 0;
  for (const pid of await fs.readdir("/proc")) {
    if (!/^\d+$/.test(pid)) continue;
    try {
      const command = await fs.readFile(`/proc/${pid}/cmdline`, "utf8");
      if (!command.includes("chrome") || !(await fs.readFile(`/proc/${pid}/environ`, "utf8")).includes(`SPEED_MARK=${profile}`)) continue;
      total += Number(/^Pss:\s+(\d+)/m.exec(await fs.readFile(`/proc/${pid}/smaps_rollup`, "utf8"))[1]);
    } catch {}
  }
  return total / 1024;
}

async function measure(extension) {
  const server = await serve();
  server.page("site.test/", PAGE);
  server.page("site.test/frame.html", "<!doctype html><p>рамка</p>");
  const mark = `${process.pid}-${extension ? "on" : "off"}`;
  process.env.SPEED_MARK = mark;
  const browser = await launch({ extension, server });
  await pause(3000);
  const page = await browser.context.newPage();
  for (let round = 0; round < WARMUP; round++) await page.goto("http://site.test/");
  const times = { load: [], paint: [], hidden: [] };
  for (let round = 0; round < ROUNDS; round++) {
    await page.goto("http://site.test/");
    await pause(60);
    const now = await page.evaluate(() => ({
      load: performance.getEntriesByType("navigation")[0].loadEventEnd,
      paint: performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? 0,
      hidden: self.hiddenAt ?? 0,
    }));
    for (const key of Object.keys(times)) times[key].push(now[key]);
  }
  for (let count = 1; count < TABS; count++) await (await browser.context.newPage()).goto(`http://site.test/?${count}`);
  await pause(4000);
  const used = await memory(mark);
  await browser.close();
  server.close();
  return { load: middle(times.load), paint: middle(times.paint), hidden: middle(times.hidden), used };
}

const off = await measure(undefined);
const on = await measure(EXTENSION);
const show = value => value.toFixed(1).padStart(8);
console.log(`                         без      с`);
console.log(`загрузка страницы, мс ${show(off.load)}${show(on.load)}`);
console.log(`первая отрисовка, мс  ${show(off.paint)}${show(on.paint)}`);
console.log(`реклама скрыта на, мс ${" ".repeat(8)}${show(on.hidden)}`);
console.log(`память, ${TABS} вкладок, МБ ${show(off.used)}${show(on.used)}`);
process.exit(0);
