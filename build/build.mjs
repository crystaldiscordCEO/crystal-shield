import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { buildCosmetic, buildShards } from "./cosmetic.mjs";
import { buildNetwork } from "./network.mjs";
import { compileText } from "./compile.mjs";
import { loadLibrary, ScriptletSet } from "./scriptlets.mjs";
import { loadList } from "./download.mjs";
import { localeFile } from "./messages.mjs";
import { zip } from "./zip.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SOURCE = path.join(ROOT, "extension");
const RESOURCES = path.join(ROOT, "vendor/ublock/src/web_accessible_resources");
const NAME = "crystal-shield";
const OWN_SITES = /(^|\.)(youtube|youtube-nocookie|youtubekids)(\.com|\.\*)(>>)?$/;
const HOST_LINE = /^\|\|[a-z0-9.-]+\^$/;
const FEED_FORMAT = 1;
const NOT_RESOURCES = new Set(["README.txt", "click2load.html", "dom-inspector.html", "epicker-ui.html"]);

const digest = text => createHash("sha256").update(text).digest("hex");
const readJSON = async file => JSON.parse(await fs.readFile(file, "utf8"));

async function save(folder, name, value) {
  const file = path.join(folder, name);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const text = typeof value === "string" ? value : JSON.stringify(value);
  await fs.writeFile(file, text);
  return digest(text);
}

function withoutOwnSites(scriptlets) {
  const out = new Map();
  for (const [key, filter] of scriptlets) {
    const matches = filter.matches?.filter(host => !OWN_SITES.test(host));
    if (filter.matches?.length && !matches.length) continue;
    out.set(key, { ...filter, args: [...filter.args], matches });
  }
  return out;
}

function moveDotless(hosts, put) {
  for (const [host, record] of [...hosts]) {
    if (host.includes(".")) continue;
    hosts.delete(host);
    if (/^[a-z0-9-]+$/i.test(host)) put(`(?:^|\\.)${host}$`, record);
  }
}

async function walk(folder, base = folder) {
  const entries = await fs.readdir(folder, { withFileTypes: true });
  const files = await Promise.all(entries.map(entry => {
    const full = path.join(folder, entry.name);
    return entry.isDirectory() ? walk(full, base) : [path.relative(base, full).split(path.sep).join("/")];
  }));
  return files.flat().sort();
}

async function sourceText(source, hours) {
  if (typeof source === "string") return loadList(source, hours);
  const text = await loadList(source.url, hours);
  return text.split("\n").filter(line => HOST_LINE.test(line)).map(line => `${line}$${source.only}`).join("\n");
}

const pagesOf = hosts => [...hosts].sort().filter(host => host.includes("."));

export async function build({ lists, dist, version, extra = "", hours = 0, now = new Date(), say = () => {} }) {
  const out = path.join(dist, NAME);
  const feedFolder = path.join(dist, "filters");
  const built = `${now.toISOString().slice(0, 19)}Z`;
  await fs.rm(out, { recursive: true, force: true });
  await fs.rm(feedFolder, { recursive: true, force: true });
  await fs.cp(SOURCE, out, { recursive: true });
  for (const language of ["ru", "en"]) await save(out, `_locales/${language}/messages.json`, localeFile(language));

  const scriptlets = new ScriptletSet(await loadLibrary());
  const info = { version, built, scripts: [], lists: {} };
  const feed = { format: FEED_FORMAT, stamp: built, version, files: {} };
  const popups = {};
  const pages = new Set();
  const forShards = [];

  for (const { id, sources = [], text } of lists) {
    const texts = text === undefined ? await Promise.all(sources.map(source => sourceText(source, hours))) : [text];
    if (id === "ads") texts.unshift(extra);
    const compiled = await compileText(id, texts.join("\n"));
    const network = buildNetwork(compiled.rules);
    const cosmetic = buildCosmetic(compiled);
    const { table, records } = scriptlets.add(id, withoutOwnSites(compiled.scriptlets));
    if (table.size) info.scripts.push(id);
    moveDotless(cosmetic.hosts, (host, record) => cosmetic.odd.push({ host, record: record.map(set => [...set]) }));
    moveDotless(records.hosts, (host, record) => records.odd.set(`/${host}/`, record));
    forShards.push({ id, cosmetic, calls: records });
    popups[id] = network.popups;
    if (id === "malware") for (const host of [...network.pages, ...network.hosts]) pages.add(host);
    const hides = compiled.generic.length + compiled.specific.size;
    info.lists[id] = { filters: compiled.accepted + hides + compiled.scriptlets.size, rules: network.rules.length + network.regex.length };
    for (const [name, value] of [["rules", network.rules], ["regex", network.regex], ["generic", cosmetic.generic]]) {
      await save(out, `data/${name}/${id}.json`, value);
      feed.files[`${name}/${id}.json`] = await save(feedFolder, `${name}/${id}.json`, value);
    }
    say(`${id.padEnd(11)} фильтров ${info.lists[id].filters}, сетевых правил ${info.lists[id].rules}, скрываемых элементов ${hides}`);
  }

  const { shards, odd } = buildShards(forShards);
  for (const [index, shard] of shards.entries()) await save(out, `data/sites/${index}.json`, shard);
  for (const [name, value] of Object.entries({ "odd.json": odd, "popups.json": popups, "pages.json": pagesOf(pages) })) {
    await save(out, `data/${name}`, value);
    feed.files[name] = await save(feedFolder, name, value);
  }
  feed.files["sites.json"] = await save(feedFolder, "sites.json", shards);
  await save(out, "data/info.json", info);
  await save(feedFolder, "feed.json", feed);

  const scripts = await scriptlets.write(new URL(`file://${out}/scripts/`), `_${digest(version + built).slice(0, 14)}`);
  const resources = (await fs.readdir(RESOURCES)).filter(name => !NOT_RESOURCES.has(name));
  await fs.mkdir(path.join(out, "web"), { recursive: true });
  for (const name of resources) await fs.copyFile(path.join(RESOURCES, name), path.join(out, "web", name));

  const manifest = await readJSON(path.join(SOURCE, "manifest.json"));
  manifest.version = version;
  manifest.declarative_net_request = {
    rule_resources: lists.map(({ id, enabled }) => ({ id, enabled, path: `data/rules/${id}.json` })),
  };
  manifest.web_accessible_resources = [
    { resources: resources.map(name => `web/${name}`), matches: ["<all_urls>"], use_dynamic_url: true },
    { resources: ["ui/blocked.html"], matches: ["<all_urls>"], use_dynamic_url: true },
  ];
  await save(out, "manifest.json", `${JSON.stringify(manifest, null, 2)}\n`);
  await fs.copyFile(path.join(ROOT, "LICENSE"), path.join(out, "LICENSE"));

  const names = await walk(out);
  const archive = zip(await Promise.all(names.map(async name => ({ name: `${NAME}/${name}`, data: await fs.readFile(path.join(out, name)) }))));
  await fs.writeFile(path.join(dist, `${NAME}.zip`), archive);
  return { out, feed: feedFolder, info, skipped: scriptlets.skipped, scripts, archive: archive.length };
}

async function main() {
  const started = Date.now();
  const say = text => process.stdout.write(`${text}\n`);
  const { version } = await readJSON(path.join(ROOT, "package.json"));
  const result = await build({
    lists: await readJSON(path.join(ROOT, "build/lists.json")),
    dist: path.join(ROOT, "dist"),
    version,
    extra: await fs.readFile(path.join(ROOT, "build/crystal.txt"), "utf8"),
    hours: Number(process.argv.find(text => text.startsWith("--cache="))?.slice(8) ?? 0),
    say,
  });
  const lists = Object.values(result.info.lists);
  const sum = key => lists.reduce((total, list) => total + list[key], 0);
  say(`\nВсего фильтров ${sum("filters")}, сетевых правил ${sum("rules")}`);
  say(`Пропущено скриптов: требуют доверия ${result.skipped.trusted}, неизвестны ${result.skipped.unknown.size}`);
  say(`Скрипты: ${Object.entries(result.scripts).map(([name, size]) => `${name} ${Math.round(size / 1024)} КБ`).join(", ")}`);
  say(`Архив ${(result.archive / 1048576).toFixed(1)} МБ, готово за ${((Date.now() - started) / 1000).toFixed(1)} с`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
