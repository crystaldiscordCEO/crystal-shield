import assert from "node:assert/strict";
import test from "node:test";
import { candidateHosts, hostCovered, hostOf, shardOf, siteLabel, siteOf } from "../../extension/core/host.js";
import { parseRules } from "../../extension/core/rules.js";
import { fill } from "../../extension/core/words.js";
import { compareRules, isHarmless, newer } from "../../extension/core/update.js";

test("имя сайта не зависит от зоны и поддомена", () => {
  for (const host of ["shop.com", "www.shop.co.uk", "a.b.shop.com.ua", "shop.*"]) assert.equal(siteLabel(host), "shop", host);
  assert.equal(shardOf("shop.com"), shardOf("m.shop.co.uk"));
  assert.equal(siteOf("www.shop.com"), "shop.com");
  assert.equal(hostOf("https://a.b.com:8080/x"), "a.b.com");
  assert.equal(hostOf("chrome://settings"), "");
});

test("поддомен покрывается сайтом, похожее имя нет", () => {
  const sites = new Set(["shop.com"]);
  assert.ok(hostCovered("m.shop.com", sites));
  assert.ok(!hostCovered("notshop.com", sites));
  assert.deepEqual(candidateHosts("a.shop.com"), ["a.shop.com", "shop.com", "com", "a.shop.*", "a.*", "shop.*"]);
});

test("свои правила", () => {
  const { network, hide, errors } = parseRules([
    "! заметка", "example.com", "||ads.example.com^", "@@good.com", "/banner/*", "пример.рф",
    "example.com,shop.ru##.promo", "##.everywhere", "google", "a", "example.com##", "example.com$script",
  ].join("\n"));
  assert.deepEqual(network, [
    { allow: false, host: "example.com" },
    { allow: false, host: "ads.example.com" },
    { allow: true, host: "good.com" },
    { allow: false, filter: "/banner/*" },
    { allow: false, host: "xn--e1afmkfd.xn--p1ai" },
  ]);
  assert.deepEqual(hide, { "example.com": [".promo"], "shop.ru": [".promo"], "*": [".everywhere"] });
  assert.deepEqual(errors.map(({ line }) => line), [9, 10, 11, 12]);
});

test("подстановка чисел в текст", () => {
  assert.equal(fill("Всего $COUNT$ с $DATE$", [5, "мая"]), "Всего 5 с мая");
  assert.equal(fill("Готово"), "Готово");
  assert.equal(fill(undefined), "");
});

test("сравнение версий", () => {
  assert.ok(newer("1.0.1", "1.0.0"));
  assert.ok(newer("1.10.0", "1.9.9"));
  assert.ok(!newer("1.0.0", "1.0.0"));
  assert.ok(!newer("0.9", "1.0.0"));
  assert.ok(!newer("<b>", "1.0.0"));
});

const block = host => ({ priority: 1, action: { type: "block" }, condition: { requestDomains: [host] } });

test("в обновлении остаются только отличия", () => {
  const before = [{ id: 1, ...block("a.com") }, { id: 2, ...block("b.com") }];
  const after = [{ id: 7, ...block("b.com") }, { id: 8, ...block("c.com") }];
  assert.deepEqual(compareRules(before, after), { add: [block("c.com")], off: [1] });
});

test("обновление не может увести на чужой сайт или подменить ответ", () => {
  const condition = { urlFilter: "a" };
  const redirect = value => ({ action: { type: "redirect", redirect: value }, condition });
  assert.ok(isHarmless(redirect({ extensionPath: "/web/noop.js" })));
  assert.ok(isHarmless(redirect({ transform: { queryTransform: { removeParams: ["utm"] } } })));
  assert.ok(!isHarmless(redirect({ url: "https://evil.com" })));
  assert.ok(!isHarmless(redirect({ extensionPath: "/ui/options.html" })));
  assert.ok(!isHarmless(redirect({ regexSubstitution: "https://evil.com" })));
  assert.ok(!isHarmless(redirect({ transform: { host: "evil.com" } })));
  assert.ok(!isHarmless({ action: { type: "modifyHeaders", requestHeaders: [{ header: "cookie", operation: "set", value: "x" }] }, condition }));
  assert.ok(!isHarmless({ action: { type: "modifyHeaders", responseHeaders: [{ header: "access-control-allow-origin", operation: "set", value: "*" }] }, condition }));
  assert.ok(isHarmless({ action: { type: "modifyHeaders", responseHeaders: [{ header: "content-security-policy", operation: "append", value: "x" }] }, condition }));
});
