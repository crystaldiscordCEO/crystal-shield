import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

export const pause = time => new Promise(resolve => setTimeout(resolve, time));

export async function until(check, what, limit = 8000) {
  const end = Date.now() + limit;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`не дождались: ${what}`);
    await pause(50);
  }
}

export async function launch({ extension, server, args = [], profile: given, language = "ru", scale = 1 } = {}) {
  const profile = given ?? await fs.mkdtemp(path.join(os.tmpdir(), "crystal-shield-"));
  const context = await chromium.launchPersistentContext(profile, {
    executablePath: process.env.CHROME,
    headless: false,
    viewport: { width: 1200, height: 800 },
    deviceScaleFactor: scale,
    env: { ...process.env, LANGUAGE: language, LANG: `${language}.UTF-8` },
    args: [
      "--headless=new",
      "--no-sandbox",
      "--no-proxy-server",
      "--ignore-certificate-errors",
      `--lang=${language}`,
      ...(extension ? [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`] : []),
      ...(server ? [`--host-resolver-rules=MAP *:80 127.0.0.1:${server.port}, MAP *:443 127.0.0.1:${server.securePort}, MAP * 127.0.0.1`] : []),
      ...args,
    ],
  });
  const close = async () => {
    await context.close();
    if (!given) await fs.rm(profile, { recursive: true, force: true });
  };
  if (!extension) return { context, close };
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
  const id = new URL(worker.url()).host;
  await until(() => worker.evaluate(async () => Boolean((await chrome.storage.local.get("listRules")).listRules)).catch(() => false), "запуск расширения", 30_000);
  return { context, worker, id, close };
}
