(() => {
  if (self.crystalPage) return;
  self.crystalPage = true;

  const MOST = 3000;
  const LOADING_GAP = 40;
  const USUAL_GAP = 120;
  const SPACE = /\s+/;
  const origins = [...(location.ancestorOrigins ?? [])];
  const nameOf = origin => {
    try { return new URL(origin).hostname; } catch { return ""; }
  };
  const host = location.hostname || nameOf(origins[0]);
  if (!host) return;

  const send = async message => {
    try { return await chrome.runtime.sendMessage(message); } catch { return null; }
  };
  const place = { host, top: origins.length ? nameOf(origins.at(-1)) : host, path: location.pathname };

  addEventListener("contextmenu", ({ target }) => { self.crystalLastElement = new WeakRef(target); }, true);

  const joinCrystal = key => {
    const tell = value => document.dispatchEvent(new CustomEvent(key, { detail: JSON.stringify(value) }));
    chrome.runtime.onMessage.addListener(({ kind, count }) => {
      if (kind === "count") tell({ count });
    });
    document.addEventListener(`${key}?`, async ({ detail }) => {
      const { popup, url } = JSON.parse(detail);
      if (popup) tell({ popup, ad: await send({ kind: "popup", url }) === true });
    });
  };

  const watchTokens = () => {
    const seen = new Set();
    const known = new Set();
    let fresh = [];
    let timer = 0;
    let last = -Infinity;

    const note = token => {
      if (seen.has(token)) return;
      seen.add(token);
      fresh.push(token);
    };
    const read = element => {
      const id = element.getAttribute("id");
      const names = element.getAttribute("class");
      if (id) note(`#${id.trim()}`);
      if (!names || known.has(names)) return;
      known.add(names);
      for (const name of names.split(SPACE)) if (name) note(`.${name}`);
    };
    const scan = root => {
      if (root.nodeType === 1) read(root);
      if (root.firstElementChild) for (const element of root.querySelectorAll("[id],[class]")) read(element);
    };
    const flush = () => {
      clearTimeout(timer);
      timer = 0;
      last = performance.now();
      const found = fresh;
      fresh = [];
      for (let start = 0; start < found.length; start += MOST) send({ kind: "tokens", ...place, tokens: found.slice(start, start + MOST) });
    };
    const plan = () => {
      if (!fresh.length) return;
      const rest = last + (document.readyState === "complete" ? USUAL_GAP : LOADING_GAP) - performance.now();
      if (rest <= 0) flush();
      else timer ||= setTimeout(flush, rest);
    };

    const observer = new MutationObserver(records => {
      const added = new Set();
      for (const { type, target, addedNodes } of records) {
        if (type === "attributes") read(target);
        else for (const node of addedNodes) if (node.nodeType === 1) added.add(node);
      }
      for (const node of added) if (!added.has(node.parentNode)) scan(node);
      plan();
    });
    observer.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "id"] });
    scan(document);
    plan();
    return () => {
      observer.disconnect();
      clearTimeout(timer);
    };
  };

  const stopTokens = watchTokens();
  send({ kind: "page", ...place }).then(async answer => {
    if (!answer?.on || !answer.generic) stopTokens();
    if (answer?.crystal && !origins.length) joinCrystal(answer.crystal);
    if (!answer?.procedural?.length) return;
    if (!self.crystalProcedural) await send({ kind: "engine" });
    self.crystalProcedural?.(answer.procedural, css => send({ kind: "style", css }));
  });
})();
