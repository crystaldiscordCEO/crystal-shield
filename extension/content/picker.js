(() => {
  if (self.crystalPicker) {
    self.crystalPicker.close();
    return;
  }
  const say = (name, ...values) => {
    const text = self.crystalWords?.[name];
    return text ? text.replace(/\$[A-Z]+\$/, String(values[0] ?? "")) : chrome.i18n.getMessage(name, values.map(String));
  };
  const host = document.createElement("div");
  const root = host.attachShadow({ mode: "closed" });
  host.style.cssText = "all:initial;position:fixed;inset:0;z-index:2147483647";
  root.innerHTML = `
    <style>
      :host { color-scheme: light; }
      * { box-sizing: border-box; font: 14px/1.4 system-ui, "Segoe UI", sans-serif; }
      .net { position: fixed; inset: 0; cursor: crosshair; }
      .net[hidden] { display: none; }
      .frame { position: fixed; pointer-events: none; backdrop-filter: invert(1); outline: 2px solid #fff; box-shadow: 0 0 0 4px #000; border-radius: 2px; }
      .frame[hidden] { display: none; }
      .panel { position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); width: min(460px, calc(100vw - 32px)); padding: 16px; border-radius: 14px; background: #fff; color: #000; box-shadow: 0 0 0 1px #000, 0 18px 50px rgb(0 0 0 / .35); }
      .panel p { margin: 0; font-weight: 600; }
      .choice { display: grid; gap: 12px; margin-top: 12px; }
      .choice[hidden] { display: none; }
      label { display: grid; gap: 6px; color: #555; font-size: 12.5px; }
      input[type=range] { width: 100%; accent-color: #000; }
      input[type=text] { width: 100%; padding: 8px 10px; border: 1px solid #bbb; border-radius: 8px; background: #fff; color: #000; font: 12.5px/1.4 ui-monospace, Consolas, monospace; }
      input:focus-visible, button:focus-visible { outline: 2px solid #000; outline-offset: 2px; }
      .row { display: flex; gap: 8px; }
      button { flex: 1; padding: 10px 14px; border: 1px solid #000; border-radius: 9px; background: #fff; color: #000; cursor: pointer; }
      button.main { background: #000; color: #fff; }
      button:disabled { opacity: .35; cursor: default; }
    </style>
    <div class="net"></div>
    <div class="frame" hidden></div>
    <form class="panel" role="dialog">
      <p></p>
      <div class="choice" hidden>
        <label><span class="size"></span><input type="range" min="0" value="0"></label>
        <label><span class="code"></span><input type="text" spellcheck="false" autocomplete="off"></label>
        <div class="row"><button type="button" class="again"></button><button type="submit" class="main"></button></div>
      </div>
    </form>`;
  const find = selector => root.querySelector(selector);
  const net = find(".net");
  const frame = find(".frame");
  const title = find("p");
  const choice = find(".choice");
  const range = find("input[type=range]");
  const field = find("input[type=text]");
  const submit = find(".main");
  title.textContent = say("pickerStart");
  find(".size").textContent = say("pickerSize");
  find(".code").textContent = say("pickerSelector");
  find(".again").textContent = say("pickerAgain");
  submit.textContent = say("pickerHide");
  find(".panel").setAttribute("aria-label", say("pickerStart"));

  let chain = [];
  let target = null;
  let selector = "";

  const steady = text => text.length < 40 && !/\d{4,}/.test(text) && !/^[a-z]{0,3}[-_]?[0-9a-f]{6,}$/i.test(text);
  const anchored = text => /[#.]/.test(text);
  const describe = element => {
    if (element.id && steady(element.id)) return `#${CSS.escape(element.id)}`;
    const names = [...element.classList].filter(steady).slice(0, 3).map(name => `.${CSS.escape(name)}`);
    return CSS.escape(element.localName) + names.join("");
  };
  const place = element => {
    const text = describe(element);
    if (element === document.body || text.startsWith("#") || !element.parentElement) return text;
    const same = [...element.parentElement.children].filter(other => other.localName === element.localName);
    const alike = same.filter(other => other.matches(text));
    return alike.length > 1 || !anchored(text) ? `${text}:nth-of-type(${same.indexOf(element) + 1})` : text;
  };
  const selectorOf = element => {
    const parts = [];
    for (let node = element; node && node !== document.documentElement; node = node.parentElement) {
      parts.unshift(place(node));
      const text = parts.join(" > ");
      if (anchored(text) && document.querySelectorAll(text).length === 1) return text;
    }
    return parts.join(" > ");
  };
  const valid = text => {
    try { return Boolean(text) && document.querySelectorAll(text).length > 0; } catch { return false; }
  };

  const outline = element => {
    frame.hidden = !element;
    if (!element) return;
    const box = element.getBoundingClientRect();
    frame.style.cssText = `left:${box.left}px;top:${box.top}px;width:${box.width}px;height:${box.height}px`;
  };
  const under = event => {
    host.style.pointerEvents = "none";
    net.style.pointerEvents = "none";
    const element = document.elementFromPoint(event.clientX, event.clientY);
    host.style.pointerEvents = "";
    net.style.pointerEvents = "";
    return element && element !== document.documentElement && element !== document.body && element !== host ? element : null;
  };
  const show = element => {
    target = element;
    selector = selectorOf(element);
    field.value = selector;
    submit.disabled = false;
    title.textContent = say("pickerFound", document.querySelectorAll(selector).length);
    outline(element);
  };
  const choose = element => {
    chain = [];
    for (let node = element; node && node !== document.body && node !== document.documentElement; node = node.parentElement) chain.push(node);
    if (!chain.length) return;
    range.max = String(chain.length - 1);
    range.value = "0";
    range.disabled = chain.length < 2;
    net.hidden = true;
    choice.hidden = false;
    show(chain[0]);
    range.focus();
  };
  const restart = () => {
    target = null;
    net.hidden = false;
    choice.hidden = true;
    outline(null);
    title.textContent = say("pickerStart");
  };
  const onKey = event => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopImmediatePropagation();
    close();
  };
  const follow = () => { if (target) outline(target); };
  const close = () => {
    self.removeEventListener("keydown", onKey, true);
    self.removeEventListener("scroll", follow, true);
    self.removeEventListener("resize", follow, true);
    host.remove();
    self.crystalPicker = undefined;
  };

  net.addEventListener("mousemove", event => outline(under(event)));
  net.addEventListener("click", event => {
    event.preventDefault();
    const element = under(event);
    if (element) choose(element);
  });
  range.addEventListener("input", () => show(chain[Number(range.value)]));
  field.addEventListener("input", () => {
    selector = field.value.trim();
    submit.disabled = !valid(selector);
    if (submit.disabled) return;
    const found = document.querySelectorAll(selector);
    title.textContent = say("pickerFound", found.length);
    target = found[0];
    outline(target);
  });
  find(".again").addEventListener("click", restart);
  find("form").addEventListener("submit", async event => {
    event.preventDefault();
    if (!valid(selector)) return;
    submit.disabled = true;
    await chrome.runtime.sendMessage({ kind: "hide", host: location.hostname, selector }).catch(() => {});
    close();
  });
  self.addEventListener("keydown", onKey, true);
  self.addEventListener("scroll", follow, true);
  self.addEventListener("resize", follow, true);
  document.documentElement.append(host);
  self.crystalPicker = { close, choose };
  const last = self.crystalLastElement?.deref?.();
  if (last?.isConnected && self.crystalPickLast) choose(last);
  self.crystalPickLast = false;
})();
