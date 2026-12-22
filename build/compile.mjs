import { dnrRulesetFromRawLists } from "../vendor/ublock/src/js/static-dnr-filtering.js";
import redirectResources from "../vendor/ublock/src/js/redirect-resources.js";
import { expandText } from "./entities.mjs";

const ENVIRONMENT = ["chromium", "native_css_has", "mv3", "ublock", "ubol"];
const SKIPPED_RESOURCES = new Set(["click2load.html"]);

export const resourcePath = name => `/web/${name}`;

export function resourceMap() {
  const list = [];
  for (const [name, details] of redirectResources) {
    if (SKIPPED_RESOURCES.has(name) || details.requiresTrust) continue;
    const names = [name, details.alias].flat().filter(Boolean);
    for (const alias of names) list.push([alias, resourcePath(name)]);
  }
  return list;
}

export async function compileText(id, text) {
  const log = console.log;
  console.log = () => {};
  try {
    const result = await dnrRulesetFromRawLists([{ name: id, text: expandText(text) }], {
      env: ENVIRONMENT,
      extensionPaths: resourceMap(),
      networkBad: new Set(),
    });
    return {
      id,
      rules: result.network.ruleset,
      accepted: result.network.acceptedFilterCount,
      hiddenOff: result.network.generichideExclusions ?? [],
      hiddenOn: result.network.generichideInclusions ?? [],
      generic: result.genericCosmeticFilters ?? [],
      genericExceptions: result.genericCosmeticExceptions ?? [],
      specific: result.specificCosmetic ?? new Map(),
      scriptlets: result.scriptlet ?? new Map(),
    };
  } finally {
    console.log = log;
  }
}
