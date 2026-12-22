const STAMP = "filtersStamp";
const STORE = "crystal-filters-";
const memory = new Map();

let stamp;

export const storeName = value => `${STORE}${value}`;

export function currentStamp() {
  stamp ??= chrome.storage.local.get(STAMP).then(async saved => {
    const value = saved[STAMP];
    return value && await caches.has(storeName(value)) ? value : "";
  });
  return stamp;
}

export const packaged = path => chrome.runtime.getURL(`data/${path}`);

async function load(path) {
  const value = await currentStamp();
  if (value) {
    const store = await caches.open(storeName(value));
    const saved = await store.match(`https://crystal.shield/${path}`);
    if (saved) return saved.json();
  }
  const response = await fetch(packaged(path));
  return response.json();
}

export function data(path) {
  if (!memory.has(path)) {
    memory.set(path, load(path).catch(error => {
      memory.delete(path);
      throw error;
    }));
  }
  return memory.get(path);
}

export const forget = path => memory.delete(path);

export function forgetData() {
  memory.clear();
  stamp = undefined;
}

export async function useStamp(value) {
  await chrome.storage.local.set({ [STAMP]: value });
  forgetData();
  for (const name of await caches.keys()) {
    if (name.startsWith(STORE) && name !== storeName(value)) await caches.delete(name);
  }
}
