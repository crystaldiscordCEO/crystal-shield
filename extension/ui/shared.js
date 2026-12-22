import { fill, russian } from "../core/words.js";

const DATE = { day: "numeric", month: "long" };
const words = chrome.webview ? await russian() : null;

export const say = (name, ...values) => (words ? fill(words[name], values) : chrome.i18n.getMessage(name, values.map(String)));
export const ask = message => chrome.runtime.sendMessage(message);
export const language = words ? "ru" : chrome.i18n.getUILanguage();
export const number = value => value.toLocaleString(language);
export const day = value => new Date(value).toLocaleDateString(language, DATE);

export function make(tag, details = {}, ...children) {
  const { attributes = {}, ...properties } = details;
  const element = Object.assign(document.createElement(tag), properties);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  element.append(...children.filter(child => child !== null && child !== undefined));
  return element;
}

export function translate(root = document) {
  document.documentElement.lang = language;
  for (const element of root.querySelectorAll("[data-say]")) element.textContent = say(element.dataset.say);
  for (const element of root.querySelectorAll("[data-label]")) {
    element.setAttribute("aria-label", say(element.dataset.label));
    element.title = say(element.dataset.label);
  }
}
