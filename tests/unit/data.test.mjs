import assert from "node:assert/strict";
import test from "node:test";

const saved = { filtersStamp: "2026-02-01T00:00:00Z" };
const stores = new Map();
const asked = [];
globalThis.chrome = {
  runtime: { getURL: path => `chrome-extension://id/${path}` },
  storage: { local: { get: async name => ({ [name]: saved[name] }), set: async values => Object.assign(saved, values) } },
};
globalThis.caches = {
  has: async name => stores.has(name),
  keys: async () => [...stores.keys()],
  delete: async name => stores.delete(name),
  open: async name => ({ match: async url => (stores.get(name)?.has(url) ? new Response(JSON.stringify(stores.get(name).get(url))) : undefined) }),
};
globalThis.fetch = async url => {
  asked.push(url);
  return new Response(JSON.stringify({ from: "package" }));
};

const { currentStamp, data, forgetData, useStamp } = await import("../../extension/core/data.js");

test("скачанные фильтры важнее встроенных, но без них работают встроенные", async () => {
  stores.set("crystal-filters-2026-02-01T00:00:00Z", new Map([["https://crystal.shield/odd.json", { from: "update" }]]));
  assert.equal(await currentStamp(), "2026-02-01T00:00:00Z");
  assert.deepEqual(await data("odd.json"), { from: "update" });
  assert.deepEqual(asked, []);
  stores.clear();
  forgetData();
  assert.equal(await currentStamp(), "");
  assert.deepEqual(await data("odd.json"), { from: "package" });
  assert.deepEqual(asked, ["chrome-extension://id/data/odd.json"]);
});

test("после обновления старые фильтры удаляются", async () => {
  stores.set("crystal-filters-a", new Map()).set("crystal-filters-b", new Map()).set("other", new Map());
  await useStamp("b");
  assert.deepEqual([...stores.keys()], ["crystal-filters-b", "other"]);
  assert.equal(await currentStamp(), "b");
});
