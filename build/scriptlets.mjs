import fs from "node:fs/promises";
import { transform } from "esbuild";
import { builtinScriptlets } from "../vendor/ublock/src/js/resources/scriptlets.js";
import redirectResources from "../vendor/ublock/src/js/redirect-resources.js";
import { oddTarget } from "./target.mjs";

const RESOURCES = new URL("../vendor/ublock/src/web_accessible_resources/", import.meta.url);

const isOdd = host => host.includes("/");

export async function loadLibrary() {
  const entries = new Map();
  const aliases = new Map();
  for (const { name, aliases: other = [], fn, world = "MAIN", dependencies = [], requiresTrust } of builtinScriptlets) {
    entries.set(name, { name, call: fn.name, code: fn.toString(), world, needs: dependencies, trusted: requiresTrust === true });
    for (const alias of other) aliases.set(alias, name);
  }
  let count = 0;
  for (const [name, details] of redirectResources) {
    if (!name.endsWith(".js") || details.data !== "text" || entries.has(name)) continue;
    const source = await fs.readFile(new URL(name, RESOURCES), "utf8");
    const call = `resource${++count}`;
    entries.set(name, { name, call, code: `function ${call}() {\n${source}\n}`, world: "MAIN", needs: [], trusted: false });
    for (const alias of [details.alias].flat().filter(Boolean)) aliases.set(alias, name);
  }
  const find = token => {
    const name = token.endsWith(".js") ? token : `${token}.js`;
    return entries.get(name) ?? entries.get(aliases.get(name)) ?? entries.get(aliases.get(token));
  };
  return { entries, find };
}

class Table {
  constructor() {
    this.calls = new Map();
    this.args = new Map();
    this.hosts = new Map();
    this.odd = new Map();
  }

  static number(map, key) {
    if (!map.has(key)) map.set(key, map.size);
    return map.get(key);
  }

  call(index, args) {
    const parts = [index, ...args.map(arg => Table.number(this.args, arg))];
    return Table.number(this.calls, parts.join()) + 1;
  }

  add(host, ref) {
    const target = isOdd(host) ? this.odd : this.hosts;
    if (!target.has(host)) target.set(host, new Set());
    target.get(host).add(ref);
  }

  get size() {
    return this.hosts.size + this.odd.size;
  }

  toJSON() {
    const lines = [...this.hosts].sort(([a], [b]) => (a < b ? -1 : 1)).map(([host, refs]) => `${host} ${[...refs].join()}`);
    return {
      hosts: `\n${lines.join("\n")}\n`,
      odd: [...this.odd].map(([target, refs]) => ({ ...oddTarget(target), refs: [...refs].join() })),
      calls: [...this.calls.keys()],
      args: [...this.args.keys()],
    };
  }
}

class Records {
  constructor() {
    this.hosts = new Map();
    this.odd = new Map();
  }

  add(host, slot, text) {
    const target = isOdd(host) ? this.odd : this.hosts;
    if (!target.has(host)) target.set(host, [new Set(), new Set()]);
    target.get(host)[slot].add(text);
  }
}

const EVERYTHING = "*";

export class ScriptletSet {
  constructor(library) {
    this.library = library;
    this.used = new Map();
    this.tables = new Map();
    this.records = new Map();
    this.skipped = { trusted: 0, unknown: new Map() };
  }

  add(id, filters) {
    const table = new Table();
    const records = new Records();
    this.tables.set(id, table);
    this.records.set(id, records);
    for (const { args, matches = [], excludeMatches = [] } of filters.values()) {
      if (!args.length) {
        for (const host of excludeMatches) {
          table.add(host, 0);
          records.add(host, 1, EVERYTHING);
        }
        continue;
      }
      const entry = this.library.find(args[0]);
      if (!entry) {
        this.skipped.unknown.set(args[0], (this.skipped.unknown.get(args[0]) ?? 0) + 1);
        continue;
      }
      if (entry.trusted) {
        this.skipped.trusted++;
        continue;
      }
      if (entry.world === "ISOLATED") {
        const text = JSON.stringify([entry.name, ...args.slice(1)]);
        for (const host of matches) records.add(host, 0, text);
        for (const host of excludeMatches) records.add(host, 1, text);
        continue;
      }
      const ref = table.call(Table.number(this.used, entry.name), args.slice(1));
      for (const host of matches) table.add(host, ref);
      for (const host of excludeMatches) table.add(host, -ref);
    }
    return { table, records };
  }

  code(names) {
    const code = new Map();
    const queue = [...names];
    while (queue.length) {
      const entry = this.library.entries.get(queue.shift());
      if (!entry || code.has(entry.call)) continue;
      code.set(entry.call, entry.code);
      queue.push(...entry.needs);
    }
    return `const scriptletGlobals = {};\n${[...code.values()].join("\n")}`;
  }

  async write(folder, box) {
    await fs.mkdir(folder, { recursive: true });
    const files = {};
    const save = async (name, source) => {
      const { code } = await transform(source, { minifyWhitespace: true, minifySyntax: true, charset: "utf8", target: "chrome120", legalComments: "none" });
      await fs.writeFile(new URL(name, folder), code);
      files[name] = Buffer.byteLength(code);
    };
    const holder = `self[${JSON.stringify(box)}]`;
    const main = [...this.used.keys()];
    const isolated = [...this.library.entries.values()].filter(({ world, trusted }) => world === "ISOLATED" && !trusted).map(({ name }) => name);
    const callOf = name => this.library.entries.get(name).call;
    await save("main-library.js", `(() => {\n${this.code(main)}\n${holder} = { tables: [], functions: [${main.map(callOf)}] };\n})();`);
    for (const [id, table] of this.tables) {
      if (table.size) await save(`main-${id}.js`, `${holder}?.tables.push(${JSON.stringify(table)});`);
    }
    await save("main-run.js", runner(holder));
    await save("isolated-library.js", `(() => {\nif (self.crystalCalls) return;\n${this.code(isolated)}\nself.crystalCalls = { ${isolated.map(name => `${JSON.stringify(name)}: ${callOf(name)}`)} };\n})();`);
    return files;
  }
}

const runner = holder => `(() => {
  const box = ${holder};
  delete ${holder};
  if (!box) return;
  const origins = [location.origin, ...(location.ancestorOrigins ?? [])];
  const names = origin => {
    const start = origin.indexOf("://");
    return start < 0 ? "" : origin.slice(start + 3).replace(/:\\d+$/, "");
  };
  const expand = host => {
    const list = [];
    for (let rest = host; rest;) {
      list.push(rest);
      for (let part = rest, dot; (dot = part.lastIndexOf(".")) > 0;) list.push((part = part.slice(0, dot)) + ".*");
      const dot = rest.indexOf(".");
      rest = dot < 0 ? "" : rest.slice(dot + 1);
    }
    return list;
  };
  const own = names(origins[0]) || (location.protocol === "about:" || location.protocol === "blob:" ? names(origins[1] ?? "") : "");
  if (!own) return;
  const wanted = expand(own);
  const top = origins.length > 1 ? names(origins[origins.length - 1]) : "";
  if (top) for (const host of expand(top)) wanted.push(host + ">>");
  for (const { hosts, odd, calls, args } of box.tables) {
    const refs = new Set();
    const take = text => { for (const ref of text.split(",")) refs.add(Number(ref)); };
    for (const host of wanted) {
      const at = hosts.indexOf("\\n" + host + " ");
      if (at < 0) continue;
      const from = at + host.length + 2;
      take(hosts.slice(from, hosts.indexOf("\\n", from)));
    }
    for (const rule of odd) {
      if (new RegExp(rule.host).test(own) && (!rule.path || new RegExp(rule.path).test(location.pathname))) take(rule.refs);
    }
    if (!refs.size || refs.has(0)) continue;
    for (const ref of refs) {
      if (ref < 0 || refs.has(-ref)) continue;
      const [index, ...rest] = calls[ref - 1].split(",").map(Number);
      try { box.functions[index](...rest.map(number => args[number])); } catch {}
    }
  }
})();`;
