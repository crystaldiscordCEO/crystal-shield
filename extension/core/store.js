export const LISTS = ["ads", "privacy", "regional", "malware", "cookies", "annoyances"];

const DEFAULTS = {
  on: true,
  lists: { ads: true, privacy: true, regional: true, malware: true, cookies: false, annoyances: false },
  off: [],
  popups: true,
  badge: true,
  hidden: {},
  rules: "",
  own: [],
  ownHide: {},
  crystal: "",
};

let ready;

const complete = saved => ({ ...DEFAULTS, ...saved, lists: { ...DEFAULTS.lists, ...saved?.lists } });

export function settings() {
  ready ??= chrome.storage.local.get("settings").then(({ settings: saved }) => complete(saved));
  return ready;
}

export async function change(patch) {
  const current = await settings();
  const next = complete({ ...current, ...patch, lists: { ...current.lists, ...patch.lists } });
  ready = Promise.resolve(next);
  await chrome.storage.local.set({ settings: next });
  return next;
}

export const activeLists = current => (current.on ? LISTS.filter(id => current.lists[id]) : []);
