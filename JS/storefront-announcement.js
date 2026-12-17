const storefrontAnnouncement = (() => {
  const speeds = { slow: 9000, normal: 6500, fast: 4300 };
  const active = new WeakMap();
  const observedHeaders = new WeakSet();
  const color = value => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value : "";

  function normalize(value = {}) {
    const messages = Array.isArray(value?.messages) ? value.messages
      .filter(message => typeof message === "string")
      .map(message => message.trim().slice(0, 400))
      .filter(Boolean).slice(0, 4) : [];
    return {
      enabled: value?.enabled === true,
      messages,
      mode: ["scroll", "fade"].includes(value?.mode) ? value.mode : "static",
      speed: Object.hasOwn(speeds, value?.speed) ? value.speed : "normal",
      background: color(value?.background),
      foreground: color(value?.foreground) || "#ffffff",
      icon: storefrontIcons.has(value?.icon) ? value.icon : "truck"
    };
  }

  function render(root, saved, action) {
    if (!root) return;
    const options = normalize(saved);
    const previous = active.get(root);
    const key = JSON.stringify([options, action?.id, action?.label, action?.href]);
    if (previous?.key === key) return;
    previous?.stop();
    root.replaceChildren();
    root.hidden = !options.enabled || !options.messages.length;

    const header = root.closest(".storefront-header-group");
    if (header && typeof ResizeObserver === "function" && !observedHeaders.has(header)) {
      observedHeaders.add(header);
      new ResizeObserver(([entry]) => {
        const height = entry.borderBoxSize?.[0]?.blockSize ?? entry.target.getBoundingClientRect().height;
        document.documentElement.style.setProperty("--storefront-sticky-height", height + "px");
      }).observe(header);
    }
    if (root.hidden) {
      active.delete(root);
      return;
    }

    root.style.setProperty("--announcement-background", options.background);
    root.style.setProperty("--announcement-foreground", options.foreground);
    const viewport = document.createElement("div");
    viewport.className = "storefront-announcement-viewport";
    const text = document.createElement("span");
    text.className = "storefront-announcement-text";
    const icon = document.createElement("span");
    icon.className = "storefront-announcement-icon";
    icon.innerHTML = storefrontIcons.svg(options.icon);
    const target = document.createElement(action?.href ? "a" : action?.open ? "button" : "div");
    target.className = "storefront-announcement-target";
    if (action?.href || action?.open) {
      target.setAttribute("aria-label", options.messages[0] + " · " + action.label);
      if (action.href) target.href = action.href;
      else {
        target.type = "button";
        target.addEventListener("click", () => action.open(target));
      }
    }
    target.append(icon, viewport);
    root.append(target);

    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const animated = options.mode === "scroll" || (options.mode === "fade" && options.messages.length > 1);
    const control = document.createElement("button");
    control.type = "button";
    control.className = "storefront-announcement-control";
    if (animated) root.append(control);

    let index = 0;
    let timer;
    let paused = false;
    function next() {
      index = (index + 1) % options.messages.length;
      text.textContent = options.messages[index];
    }
    function refresh() {
      clearInterval(timer);
      const mode = motion.matches || paused || !animated ? "static" : options.mode;
      root.dataset.motion = mode;
      text.textContent = options.messages[index];
      viewport.replaceChildren(text);
      if (mode === "scroll") {
        const track = document.createElement("span");
        track.className = "storefront-announcement-track";
        const group = document.createElement("span");
        group.textContent = options.messages.join(" \u00a0·\u00a0 ");
        const duplicate = group.cloneNode(true);
        duplicate.setAttribute("aria-hidden", "true");
        track.append(group, duplicate);
        viewport.replaceChildren(track);
        const duration = Math.max(11, group.getBoundingClientRect().width / (440000 / speeds[options.speed]));
        track.style.animationDuration = duration + "s";
      }
      if (mode === "fade") {
        timer = setInterval(() => {
          if (document.hidden) return;
          next();
          text.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 360 });
        }, speeds[options.speed]);
      }
      control.hidden = motion.matches && options.messages.length < 2;
      control.textContent = motion.matches || paused ? "▶" : "Ⅱ";
      control.setAttribute("aria-label", motion.matches ? "Mostrar mensagem seguinte" :
        paused ? "Retomar animação" : "Pausar animação");
    }
    control.addEventListener("click", () => {
      if (motion.matches) next();
      else {
        paused = !paused;
        refresh();
      }
    });
    motion.addEventListener("change", refresh);
    active.set(root, { key, stop() {
      clearInterval(timer);
      motion.removeEventListener("change", refresh);
    } });
    refresh();
  }

  return { render };
})();
