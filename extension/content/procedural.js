(() => {
  if (self.crystalProcedural) return;

  const UNSEEN = new Set(["HEAD", "LINK", "META", "SCRIPT", "STYLE"]);
  const BUDGET = 60;
  const REST = 1500;
  const HIDDEN = "display:none!important";

  const toRegex = (text, exact = false) => {
    if (text === "") return /^/;
    const parts = /^\/(.+)\/([imu]*)$/.exec(text);
    if (parts) return new RegExp(parts[1], parts[2]);
    const body = text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(exact ? `^${body}$` : body);
  };

  const token = () => {
    const bytes = crypto.getRandomValues(new Uint8Array(8));
    return `x${Array.from(bytes, byte => (byte % 36).toString(36)).join("")}`;
  };

  const beside = (node, selector) => {
    const parent = node.parentElement;
    if (!parent) return [];
    let place = 1;
    for (let before = node.previousElementSibling; before; before = before.previousElementSibling) place++;
    return [...parent.querySelectorAll(`:scope > :nth-child(${place})${selector}`)];
  };

  const keep = test => nodes => nodes.filter(test);
  const styleTest = pseudo => ({ name, pseudo: own, value }) => {
    const [source, flags] = [value].flat();
    const regex = new RegExp(source, flags);
    const target = pseudo ?? (own ? `::${own}` : null);
    return keep(node => regex.test(getComputedStyle(node, target)?.[name] ?? ""));
  };

  const shadowOf = node => {
    try { return chrome.dom?.openOrClosedShadowRoot(node) ?? node.shadowRoot; } catch { return node.shadowRoot; }
  };

  const others = nodes => {
    const targets = nodes.filter(node => !nodes.some(other => other !== node && other.contains(node)));
    const kept = new Set(targets);
    const dropped = new Set();
    for (const target of targets) {
      for (let node = target; node && node !== document.body && node !== document.head; node = node.parentElement) {
        kept.add(node);
        for (const sibling of node.parentElement?.children ?? []) {
          if (sibling !== node && !UNSEEN.has(sibling.tagName)) dropped.add(sibling);
        }
      }
    }
    return [...dropped].filter(node => !kept.has(node));
  };

  const xpath = expression => {
    const compiled = document.createExpression(expression, null);
    return nodes => nodes.flatMap(node => {
      const result = compiled.evaluate(node, XPathResult.UNORDERED_NODE_SNAPSHOT_TYPE, null);
      return Array.from({ length: result.snapshotLength }, (_, index) => result.snapshotItem(index)).filter(found => found.nodeType === 1);
    });
  };

  const inside = selector => {
    if (/^(?:\s*[+~]|:)/.test(selector)) return nodes => nodes.flatMap(node => beside(node, selector));
    const scoped = /^\s*>/.test(selector) ? `:scope ${selector.trim()}` : selector;
    return nodes => nodes.flatMap(node => [...node.querySelectorAll(scoped)]);
  };

  const upward = target => nodes => nodes.map(node => {
    if (typeof target === "string") return node.parentElement?.closest(target);
    let place = node;
    for (let step = 0; step < target && place; step++) place = place.parentElement;
    return place;
  }).filter(Boolean);

  const property = ({ attr, value }) => {
    const path = attr.split(".");
    const regex = value ? toRegex(value, true) : null;
    return keep(node => {
      const found = path.reduce((owner, key) => owner?.[key], node);
      return regex ? regex.test(found) : found !== undefined;
    });
  };

  const attributes = ({ attr, value }) => {
    const names = toRegex(attr, true);
    const values = toRegex(value, true);
    return keep(node => node.getAttributeNames().some(name => names.test(name) && values.test(node.getAttribute(name))));
  };

  const STEPS = {
    "has": (argument, again) => { const inner = build(argument, again); return keep(node => inner.fits(node)); },
    "not": (argument, again) => { const inner = build(argument, again); return keep(node => !inner.fits(node)); },
    "has-text": argument => { const regex = toRegex(argument); return keep(node => regex.test(node.textContent)); },
    "matches-attr": attributes,
    "matches-css": styleTest(),
    "matches-css-after": styleTest("::after"),
    "matches-css-before": styleTest("::before"),
    "matches-media": (argument, again) => {
      const media = matchMedia(argument);
      media.addEventListener("change", again);
      return keep(() => media.matches);
    },
    "matches-path": (argument, again) => {
      const regex = toRegex(argument.replace(/[^\x00-\x7f]/gu, encodeURIComponent));
      self.navigation?.addEventListener("navigatesuccess", again);
      return keep(() => regex.test(location.pathname + location.search));
    },
    "matches-prop": property,
    "min-text-length": argument => keep(node => node.textContent.length >= argument),
    "others": () => others,
    "shadow": argument => nodes => nodes.flatMap(node => [...(shadowOf(node)?.querySelectorAll(argument) ?? [])]),
    "spath": inside,
    "upward": upward,
    "watch-attr": (argument, again) => {
      const observer = new MutationObserver(again);
      const options = { attributes: true, subtree: true, ...(argument?.length ? { attributeFilter: argument } : {}) };
      const seen = new WeakSet();
      return nodes => {
        for (const node of nodes) if (!seen.has(node)) { seen.add(node); observer.observe(node, options); }
        return nodes;
      };
    },
    "xpath": xpath,
  };
  STEPS["if"] = STEPS.has;
  STEPS["if-not"] = STEPS.not;

  function build({ selector, tasks = [] }, again) {
    const steps = tasks.map(([name, argument]) => {
      if (!STEPS[name]) throw new Error(name);
      return STEPS[name](argument, again);
    });
    const start = root => {
      if (!selector) return [root];
      if (root === document) return [...document.querySelectorAll(selector)];
      if (/^[+~]/.test(selector)) return beside(root, selector);
      return [...root.querySelectorAll(selector.startsWith(">") ? `:scope ${selector}` : selector)];
    };
    const run = nodes => {
      let list = nodes;
      for (const step of steps) {
        if (!list.length) break;
        list = step(list);
      }
      return list;
    };
    return { all: () => [...new Set(run(start(document)))], fits: node => start(node).some(first => run([first]).length > 0) };
  }

  self.crystalProcedural = (filters, addStyle) => {
    const marks = new Map();
    let styled = new Set();
    let frame = 0;

    const again = () => { frame ||= requestAnimationFrame(run); };
    const markFor = style => {
      if (!marks.has(style)) {
        const name = token();
        marks.set(style, name);
        addStyle(`[${name}]{${style}}`);
      }
      return marks.get(style);
    };

    const rules = [];
    for (const { selector, tasks, action = [] } of filters) {
      try {
        const [name = "style", value = HIDDEN] = action;
        rules.push({ target: build({ selector, tasks }, again), name, value: value || HIDDEN, resumeAt: 0 });
      } catch {}
    }

    const act = {
      "style": (node, value) => { node.setAttribute(markFor(value), ""); styled.add(node); },
      "remove": node => { node.remove(); node.textContent = ""; },
      "remove-attr": (node, value) => { const regex = toRegex(value, true); for (const name of node.getAttributeNames()) if (regex.test(name)) node.removeAttribute(name); },
      "remove-class": (node, value) => { const regex = toRegex(value, true); for (const name of [...node.classList]) if (regex.test(name)) node.classList.remove(name); },
    };

    function run() {
      frame = 0;
      const before = styled;
      styled = new Set();
      for (const rule of rules) {
        const started = performance.now();
        if (started < rule.resumeAt) { for (const node of rule.last ?? []) if (rule.name === "style") act.style(node, rule.value); continue; }
        try {
          rule.last = rule.target.all();
          for (const node of rule.last) act[rule.name]?.(node, rule.value);
        } catch {}
        const spent = performance.now() - started;
        if (spent > BUDGET) { rule.resumeAt = started + REST; setTimeout(again, REST); }
      }
      for (const node of before) if (!styled.has(node)) for (const name of marks.values()) node.removeAttribute(name);
    }

    new MutationObserver(again).observe(document, { childList: true, subtree: true });
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", run, { once: true });
    run();
  };
})();
