import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const CACHE = fileURLToPath(new URL("../.cache/lists/", import.meta.url));
const INCLUDE = /^!#include\s+(\S+)\s*$/;
const DEPTH = 4;

const fileFor = url => path.join(CACHE, url.replace(/^https?:\/\//, "").replace(/[^\w.-]+/g, "_"));

async function fresh(file, hours) {
  try {
    const { mtimeMs } = await fs.stat(file);
    return Date.now() - mtimeMs < hours * 3_600_000;
  } catch {
    return false;
  }
}

async function request(url) {
  let failure;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) await new Promise(done => setTimeout(done, 1500 * 2 ** attempt));
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const text = await response.text();
      if (text.trim().length < 20 || /^\s*<(!doctype|html)/i.test(text)) throw new Error("не похоже на список фильтров");
      return text;
    } catch (error) {
      failure = error;
    }
  }
  throw new Error(`${url}: ${failure.message}`);
}

async function download(url, hours) {
  const file = fileFor(url);
  if (hours && await fresh(file, hours)) return fs.readFile(file, "utf8");
  const text = await request(url);
  await fs.mkdir(CACHE, { recursive: true });
  await fs.writeFile(file, text);
  return text;
}

export function includeTarget(line, base) {
  const match = INCLUDE.exec(line);
  if (!match) return null;
  const target = new URL(match[1], base);
  const folder = new URL(".", base);
  return target.href.startsWith(folder.href) ? target.href : null;
}

export async function loadList(url, hours = 0, depth = 0, seen = new Set()) {
  if (seen.has(url)) return "";
  seen.add(url);
  const text = await download(url, hours);
  const lines = await Promise.all(text.split(/\r?\n/).map(line => {
    const target = depth < DEPTH ? includeTarget(line, url) : null;
    return target ? loadList(target, hours, depth + 1, seen) : line;
  }));
  return lines.join("\n");
}
