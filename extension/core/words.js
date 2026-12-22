export async function russian() {
  const file = await fetch(chrome.runtime.getURL("_locales/ru/messages.json"));
  return Object.fromEntries(Object.entries(await file.json()).map(([name, { message }]) => [name, message]));
}

export function fill(text, values = []) {
  const names = [...new Set((text ?? "").match(/\$[A-Z]+\$/g))];
  return names.reduce((result, name, index) => result.replaceAll(name, String(values[index] ?? "")), text ?? "");
}
