import { ask, day, make, number, say, translate } from "./shared.js";
import { hostCovered, siteOf } from "../core/host.js";
import { parseRules } from "../core/rules.js";

const LISTS = [
  ["ads", "listAds"],
  ["privacy", "listPrivacy"],
  ["regional", "listRegional"],
  ["malware", "listMalware"],
  ["cookies", "listCookies"],
  ["annoyances", "listAnnoyances"],
];

const byId = id => document.getElementById(id);
let state;

const isSelector = text => {
  try {
    document.createDocumentFragment().querySelector(text);
    return true;
  } catch {
    return false;
  }
};

async function save(patch) {
  state.settings = await ask({ kind: "change", patch }) ?? state.settings;
  draw();
}

function toggle({ title, hint, extra, on, enabled = true, change }) {
  const button = make("button", { className: "toggle", disabled: !enabled, attributes: { role: "switch", "aria-checked": String(on), type: "button" } },
    make("span", {},
      make("strong", { textContent: say(title) }, extra ? make("em", { textContent: extra }) : null),
      make("small", { textContent: say(hint) })),
    make("i", { className: "knob" }));
  button.addEventListener("click", () => {
    button.setAttribute("aria-checked", String(!on));
    change(!on);
  });
  return button;
}

function row(text, code, remove) {
  const button = make("button", { type: "button", textContent: say("remove"), attributes: { "aria-label": `${say("remove")}: ${code || text}` } });
  button.addEventListener("click", remove);
  return make("li", {}, make("span", {}, text, code ? make("code", { textContent: code }) : null), button);
}

const none = name => make("li", { className: "none", textContent: say(name) });

function drawToggles() {
  const { settings, info } = state;
  const lists = settings.crystal ? LISTS.filter(([id]) => id !== "cookies") : LISTS;
  if (settings.crystal) byId("general").replaceChildren(make("p", { className: "hint", textContent: say("inCrystal") }));
  else byId("general").replaceChildren(toggle({ title: "everywhere", hint: "everywhereHint", on: settings.on, change: on => save({ on }) }));
  byId("lists").replaceChildren(
    ...lists.map(([id, name]) => toggle({
      title: name,
      hint: `${name}Hint`,
      extra: say("rulesCount", number(info.lists[id].filters)),
      on: settings.lists[id],
      enabled: settings.on,
      change: on => save({ lists: { [id]: on } }),
    })),
    toggle({ title: "popups", hint: "popupsHint", on: settings.popups, enabled: settings.on, change: popups => save({ popups }) }),
    settings.crystal ? "" : toggle({ title: "badge", hint: "badgeHint", on: settings.badge, change: badge => save({ badge }) }),
  );
}

function drawSites() {
  const { off } = state.settings;
  byId("sites").replaceChildren(...(off.length ? off.map(host => row(host, "", () => save({ off: off.filter(name => name !== host) }))) : [none("sitesEmpty")]));
}

function drawHidden() {
  const { hidden } = state.settings;
  const rows = Object.entries(hidden).flatMap(([host, list]) => list.map(selector => row(host, selector, () => {
    const rest = list.filter(text => text !== selector);
    const { [host]: _, ...others } = hidden;
    save({ hidden: rest.length ? { ...others, [host]: rest } : others });
  })));
  byId("hidden").replaceChildren(...(rows.length ? rows : [none("hiddenEmpty")]));
}

function drawUpdate() {
  byId("updated").textContent = say("filtersFrom", day(state.update.filters));
}

function draw() {
  drawToggles();
  drawSites();
  drawHidden();
  drawUpdate();
}

byId("site").addEventListener("submit", async event => {
  event.preventDefault();
  const field = event.target.elements.host;
  const message = event.target.nextElementSibling;
  let host = "";
  try {
    host = siteOf(new URL(/^https?:\/\//.test(field.value) ? field.value : `http://${field.value.trim()}`).hostname);
  } catch {}
  if (!host.includes(".")) {
    message.textContent = say("siteWrong");
    field.focus();
    return;
  }
  message.textContent = "";
  field.value = "";
  const { off } = state.settings;
  if (!hostCovered(host, new Set(off))) await save({ off: [...off, host].sort() });
});

byId("rules").addEventListener("submit", async event => {
  event.preventDefault();
  const text = event.target.elements.text.value;
  const message = event.target.querySelector(".message");
  const { network, hide, errors } = parseRules(text, isSelector);
  await save({ rules: text, own: network, ownHide: hide });
  message.textContent = errors.length ? say("rulesErrors", errors.map(({ line }) => line).join(", ")) : say("saved");
});

byId("update").addEventListener("click", async ({ target }) => {
  const message = byId("checked");
  target.disabled = true;
  message.textContent = say("updateChecking");
  const answer = await ask({ kind: "update" });
  state = await ask({ kind: "everything" }) ?? state;
  draw();
  target.disabled = false;
  message.textContent = say({ updated: "updateDone", fresh: "updateFresh" }[answer?.state] ?? "updateFailed");
});

translate();
byId("site").elements.host.placeholder = say("sitePlaceholder");
byId("site").elements.host.setAttribute("aria-label", say("sitesOff"));
byId("rules").elements.text.setAttribute("aria-label", say("rulesTitle"));
state = await ask({ kind: "everything" });
document.body.classList.toggle("crystal", Boolean(state.settings.crystal));
document.title = say("optionsTitle");
byId("about").textContent = say("aboutText", state.info.version);
byId("rules").elements.text.value = state.settings.rules;
draw();
