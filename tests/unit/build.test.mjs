import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { buildNetwork, pruneHosts } from "../../build/network.mjs";
import { compileText } from "../../build/compile.mjs";
import { expandLine } from "../../build/entities.mjs";
import { includeTarget } from "../../build/download.mjs";
import { patternToRegex } from "../../build/pattern.mjs";
import { probeOf } from "../../build/probe.mjs";
import { zip } from "../../build/zip.mjs";
import { MESSAGES } from "../../build/messages.mjs";

test("поддомены лишние, если есть сам домен", () => {
  assert.deepEqual(pruneHosts(["b.a.com", "a.com", "xa.com"]), ["a.com", "xa.com"]);
});

test("одинаковые правила склеиваются, номера идут подряд", async () => {
  const { rules } = await compileText("ads", "||a.com^\n||b.com^\n||c.com^$third-party\n||d.com^$third-party");
  const { rules: ready } = buildNetwork(rules);
  assert.equal(ready.length, 2);
  assert.deepEqual(ready.map(({ id }) => id), [1, 2]);
  assert.deepEqual(ready.map(({ condition }) => condition.requestDomains).sort(), [["a.com", "b.com"], ["c.com", "d.com"]]);
});

test("регулярные выражения отделены от обычных правил", async () => {
  const { rules } = await compileText("ads", "/^https?:\\/\\/[a-z]+\\.com\\/ad\\.js$/$script\n||a.com^");
  const { rules: ready, regex } = buildNetwork(rules);
  assert.equal(ready.length, 1);
  assert.equal(regex.length, 1);
});

test("правила, которым нужно доверие, не попадают в сборку", async () => {
  const { scriptlets } = await compileText("ads", "a.com##+js(trusted-set-cookie, x, 1)\na.com##+js(set-constant, x, 1)");
  assert.deepEqual([...scriptlets.values()].map(({ args }) => args[0]), ["set-constant"]);
});

test("зона со звёздочкой раскрывается в список", () => {
  assert.match(expandLine("||x.com^$domain=google.*|y.com"), /domain=google\.com\|google\.ru.*\|y\.com$/);
  assert.equal(expandLine("google.*##.ad"), "google.*##.ad");
});

test("вложенные списки берутся только из той же папки", () => {
  const base = "https://a.com/lists/main.txt";
  assert.equal(includeTarget("!#include more.txt", base), "https://a.com/lists/more.txt");
  assert.equal(includeTarget("!#include https://evil.com/x.txt", base), null);
  assert.equal(includeTarget("!#include ../x.txt", base), null);
  assert.equal(includeTarget("||a.com^", base), null);
});

test("адресные шаблоны", () => {
  const fits = (pattern, url) => new RegExp(patternToRegex(pattern), "i").test(url);
  assert.ok(fits("||ads.com^", "https://x.ads.com/a"));
  assert.ok(!fits("||ads.com^", "https://notads.com/a"));
  assert.ok(!fits("||ads.com^", "https://ads.company/a"));
  assert.ok(fits("/banner/*/top", "https://a.com/banner/1/top.png"));
  assert.ok(fits("|https://a.com/x|", "https://a.com/x"));
  assert.ok(!fits("|https://a.com/x|", "https://a.com/xy"));
});

test("широкие селекторы проверяются по именам на странице", () => {
  assert.deepEqual(probeOf("[class^=\"flat_\"][class*=\"_cross\"]"), { kind: "^", mark: ".", text: "flat_" });
  assert.deepEqual(probeOf("div[class=\"ad-zone\"]"), { kind: "=", mark: ".", text: "ad-zone" });
  assert.deepEqual(probeOf("[id^=\"div-gpt-ad\"]:not([class^=\"very-long-name\"])"), { kind: "^", mark: "#", text: "div-gpt-ad" });
  assert.equal(probeOf("[id^=\"a-long\"], [href]"), null);
  assert.equal(probeOf("a[href^=\"https://x.com\"]"), null);
  assert.equal(probeOf("[class*=\"Ad\" i]"), null);
  assert.equal(probeOf("[class*=\"ad\"]"), null);
});

test("архив читается обычным распаковщиком", async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "crystal-zip-"));
  const text = "привет ".repeat(500);
  await fs.writeFile(path.join(folder, "a.zip"), zip([{ name: "x/a.txt", data: Buffer.from(text) }, { name: "x/пусто.txt", data: Buffer.alloc(0) }]));
  await promisify(execFile)("python3", ["-I", "-m", "zipfile", "-e", path.join(folder, "a.zip"), folder]);
  assert.equal(await fs.readFile(path.join(folder, "x/a.txt"), "utf8"), text);
  assert.equal(await fs.readFile(path.join(folder, "x/пусто.txt"), "utf8"), "");
  await fs.rm(folder, { recursive: true });
});

test("у каждой надписи есть оба языка", () => {
  for (const [name, texts] of Object.entries(MESSAGES)) {
    assert.equal(texts.length, 2, name);
    const names = texts.map(text => [...text.matchAll(/\$([A-Z]+)\$/g)].map(match => match[1]).sort());
    assert.deepEqual(names[0], names[1], name);
    assert.ok(texts.every(text => !/[\u2013\u2014]/.test(text)), name);
  }
});

test("в коде только существующие надписи", async () => {
  const root = new URL("../../extension/", import.meta.url);
  const files = await fs.readdir(root, { recursive: true });
  for (const file of files.filter(name => /\.(js|html)$/.test(name))) {
    const text = await fs.readFile(new URL(file, root), "utf8");
    for (const [, name] of text.matchAll(/(?:\bsay\("|data-(?:say|label)=")([a-zA-Z]+)"/g)) assert.ok(name in MESSAGES, `${file}: ${name}`);
  }
});
