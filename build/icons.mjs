import fs from "node:fs/promises";
import { chromium } from "playwright-core";

const FOLDER = new URL("../extension/icons/", import.meta.url);
const BODY = "16,2 28,7 26,20 16,30 6,20 4,7";
const FACETS = "M4 7 16 13.5 28 7M16 13.5V30M6 20 16 13.5 26 20";
const SIDES = "M4 7 16 13.5 28 7M16 13.5V30";

const toolbar = (size, on) => {
  const width = size <= 16 ? 2.6 : 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="${size}" height="${size}">
    <polygon points="${BODY}" fill="${on ? "#fff" : "none"}" stroke="${on ? "#000" : "#8f8f8f"}" stroke-width="${width}" stroke-linejoin="round"/>
    ${on ? `<polygon points="16,13.5 28,7 26,20 16,30" fill="#000"/>` : ""}
    <path d="${size <= 16 ? SIDES : FACETS}" fill="none" stroke="${on ? "#000" : "#8f8f8f"}" stroke-width="${width * .7}" stroke-linejoin="round" stroke-linecap="round"/>
    ${on && size > 16 ? `<path d="M26 20 16 13.5" stroke="#fff" stroke-width="1.1"/>` : ""}
  </svg>`;
};

const tile = size => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${size}" height="${size}">
  <rect x="2" y="2" width="60" height="60" rx="14" fill="#000"/>
  <g transform="translate(8.8 8.8) scale(1.45)">
    <polygon points="4,7 16,13.5 16,30 6,20" fill="#fff"/>
    <polygon points="16,2 28,7 16,13.5 4,7" fill="#fff"/>
    <polygon points="28,7 26,20 16,30 16,13.5" fill="#fff" fill-opacity=".34"/>
    <path d="M4 7 16 13.5 28 7M16 13.5V30M6 20 16 13.5 26 20" fill="none" stroke="#000" stroke-width="1.15" stroke-linejoin="round"/>
  </g>
</svg>`;

const jobs = [
  ["on-16.png", 16, toolbar(16, true)],
  ["on-32.png", 32, toolbar(32, true)],
  ["off-16.png", 16, toolbar(16, false)],
  ["off-32.png", 32, toolbar(32, false)],
  ["on-48.png", 48, tile(48)],
  ["on-128.png", 128, tile(128)],
];

const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ["--no-sandbox"] });
const page = await browser.newPage();
await fs.mkdir(FOLDER, { recursive: true });
for (const [name, size, svg] of jobs) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>*{margin:0}svg{display:block}</style>${svg}`);
  await fs.writeFile(new URL(name, FOLDER), await page.screenshot({ omitBackground: true }));
}
await page.setViewportSize({ width: 520, height: 200 });
const shots = await Promise.all(jobs.map(async ([name, size]) => `<img style="width:${size * 1}px" src="data:image/png;base64,${(await fs.readFile(new URL(name, FOLDER))).toString("base64")}">`));
const big = await Promise.all(["on-16.png", "off-16.png", "on-32.png"].map(async name => `<img style="width:80px;image-rendering:pixelated" src="data:image/png;base64,${(await fs.readFile(new URL(name, FOLDER))).toString("base64")}">`));
await page.setContent(`<style>body{margin:0;display:grid;grid-template-columns:1fr 1fr}div{padding:12px;display:flex;flex-wrap:wrap;gap:10px;align-items:center;height:200px;box-sizing:border-box}</style><div style="background:#f1f3f4">${shots.join("")}${big.join("")}</div><div style="background:#202124">${shots.join("")}${big.join("")}</div>`);
if (process.env.PREVIEW) await fs.writeFile(process.env.PREVIEW, await page.screenshot());
await browser.close();
