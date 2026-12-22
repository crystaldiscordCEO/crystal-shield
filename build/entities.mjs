const COMMON = [
  "com", "net", "org", "ru", "su", "me", "to", "tv", "cc", "io", "co", "xyz", "site", "online", "top", "club",
  "info", "biz", "fun", "live", "pro", "lol", "ws", "is", "in", "li", "app", "dev", "space", "store", "website",
  "icu", "vip", "one", "link", "click", "world", "life", "today", "news", "video", "watch", "movie", "nl", "de",
  "fr", "it", "es", "pl", "uk", "ua", "by", "kz", "eu", "us", "se", "ch", "pw", "gg", "best", "buzz", "sbs", "cfd",
];

const WORLDWIDE = {
  google: ["com", "ru", "com.ua", "by", "kz", "de", "fr", "it", "es", "pl", "co.uk", "com.tr", "com.br", "co.jp", "ca", "nl", "se", "ch", "at", "be", "cz", "ro", "gr", "pt", "hu", "bg", "lt", "lv", "ee", "ge", "am", "az", "md", "uz", "kg", "co.il", "co.in", "com.au", "ae"],
  yandex: ["ru", "com", "net", "by", "kz", "ua", "uz", "com.tr", "com.ge", "com.am", "co.il", "ee", "lt", "lv", "md", "az", "kg", "tj", "tm", "fr", "eu"],
  amazon: ["com", "de", "fr", "it", "es", "pl", "co.uk", "com.tr", "com.br", "co.jp", "ca", "nl", "se", "in", "com.au", "com.mx", "ae", "sa", "sg", "eg", "be"],
  ebay: ["com", "de", "fr", "it", "es", "pl", "co.uk", "ca", "nl", "ch", "at", "be", "ie", "com.au", "com.hk", "com.my", "com.sg", "ph"],
};

const COSMETIC = /#@?[$?%]?#|\$@?\$/;
const OPTION = /([,$])(domain|from)=([^,]+)/g;

export function expandEntity(host) {
  if (!host.endsWith(".*")) return [host];
  const base = host.slice(0, -2);
  const endings = WORLDWIDE[base.split(".").at(-1)] ?? COMMON;
  return endings.map(ending => `${base}.${ending}`);
}

export function expandLine(line) {
  if (!line.includes(".*") || line.startsWith("!") || COSMETIC.test(line)) return line;
  return line.replace(OPTION, (match, before, name, value) => {
    if (!value.includes(".*") || value.includes("/")) return match;
    const hosts = value.split("|").flatMap(entry => {
      const not = entry.startsWith("~") ? "~" : "";
      return expandEntity(entry.slice(not.length)).map(host => not + host);
    });
    return `${before}${name}=${hosts.join("|")}`;
  });
}

export const expandText = text => text.split("\n").map(expandLine).join("\n");
