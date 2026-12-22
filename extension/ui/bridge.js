import { ask } from "./shared.js";

const answer = value => chrome.webview?.postMessage(JSON.stringify(value));

self.bridge = async ({ id, message }) => {
  answer({ id, result: await ask(message).catch(() => null) });
};

answer({ ready: true });
