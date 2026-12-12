function storefrontVariations(product) {
  var value = product && product.variations;
  var rows = [];

  if (Array.isArray(value)) {
    rows = value;
  } else if (typeof value === "string" && value.trim()) {
    try {
      var parsed = JSON.parse(value);
      rows = Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      rows = value.split(/[|,;/]+/);
    }
  }

  if (!rows.length && product && product.variation) {
    rows = String(product.variation).split(/[|,;/]+/);
  }

  var seen = new Set();
  return rows.map(function(row) {
    if (row && typeof row === "object") {
      return String(row.label || row.name || row.value || row.size || "").trim();
    }
    return String(row || "").trim();
  }).filter(function(label) {
    var key = label.toLowerCase();
    if (!label || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function storefrontRenderCartCount(id, quantity) {
  var badge = document.getElementById(id);
  badge.textContent = String(quantity);
  badge.classList.toggle("has-items", quantity > 0);
}

var storefrontCartNotice = (function() {
  var notice;
  var actions;
  var trigger;
  var lastKey;
  var lastAddedAt = -Infinity;

  function hide() {
    if (!notice || notice.hidden) return;
    var restoreFocus = notice.contains(document.activeElement) && trigger?.isConnected;
    notice.hidden = true;
    notice.querySelector("img").addEventListener("error", function(event) {
      var photo = event.currentTarget;
      photo.hidden = true;
      photo.nextElementSibling.hidden = false;
    });
    if (restoreFocus) trigger.focus({ preventScroll: true });
  }

  function mount() {
    notice = document.createElement("aside");
    notice.className = "storefront-cart-notice";
    notice.setAttribute("aria-label", "Artigo adicionado ao carrinho");
    notice.innerHTML =
      '<div class="storefront-cart-notice-item">' +
        '<span class="storefront-cart-notice-photo" aria-hidden="true"><img alt="" decoding="async">' +
          '<span hidden>' + storefrontIcons.svg("shopping-bag") + '</span></span>' +
        '<div class="storefront-cart-notice-copy">' +
          '<span class="storefront-cart-notice-status">' + storefrontIcons.svg("circle-check") + 'Adicionado ao carrinho</span>' +
          '<strong class="storefront-cart-notice-name"></strong>' +
          '<span class="storefront-cart-notice-meta"></span>' +
        '</div>' +
        '<button type="button" class="storefront-cart-notice-close" data-cart-notice-action="close" aria-label="Fechar aviso">' +
          storefrontIcons.svg("x") + '</button>' +
      '</div>' +
      '<div class="storefront-cart-notice-actions">' +
        '<button type="button" data-cart-notice-action="cart">' + storefrontIcons.svg("shopping-bag") + 'Ver carrinho</button>' +
        '<button type="button" data-cart-notice-action="checkout">Finalizar compra' + storefrontIcons.svg("arrow-right") + '</button>' +
      '</div>';
    notice.hidden = true;
    notice.addEventListener("click", function(event) {
      var action = event.target.closest("[data-cart-notice-action]")?.dataset.cartNoticeAction;
      if (!action) return;
      hide();
      actions[action]?.();
    });
    document.addEventListener("click", function(event) {
      if (!notice.contains(event.target) && !event.target.closest("[data-cart-add]")) hide();
    }, true);
    document.addEventListener("keydown", function(event) {
      if (event.key === "Escape" && !notice.hidden) hide();
    });
    window.addEventListener("pagehide", hide);
    document.body.appendChild(notice);
  }

  function show(key, item, price, openCart, checkout) {
    lastKey = key;
    lastAddedAt = performance.now();
    if (!notice) mount();
    actions = { cart: openCart, checkout: checkout };
    if (!notice.contains(document.activeElement)) trigger = document.activeElement;

    var photo = notice.querySelector("img");
    photo.hidden = !item.photo;
    if (item.photo) photo.src = item.photo;
    else photo.removeAttribute("src");
    photo.nextElementSibling.hidden = !!item.photo;
    var name = notice.querySelector(".storefront-cart-notice-name");
    name.title = name.textContent = item.name;
    var meta = [price];
    if (item.variation) meta.push("Tam. " + item.variation);
    if (item.try_on_sizes?.length) meta.push("Prova: " + item.try_on_sizes.join(", "));
    notice.querySelector(".storefront-cart-notice-meta").textContent = meta.join(" · ");
    notice.hidden = false;
    if (trigger?.matches(":focus-visible")) {
      notice.querySelector('[data-cart-notice-action="cart"]').focus({ preventScroll: true });
    }
  }

  function recentlyAdded(key) {
    return lastKey === key && performance.now() - lastAddedAt < 700;
  }

  return { show: show, hide: hide, recentlyAdded: recentlyAdded };
}());

function storefrontTryOnSizes(values, preferredSize) {
  if (!Array.isArray(values)) return [];
  var result = [];
  var seen = new Set([String(preferredSize || "").trim().toLowerCase()]);
  for (var value of values) {
    if (typeof value !== "string") continue;
    var size = value.trim();
    var key = size.toLowerCase();
    if (!size || size.length > 200 || seen.has(key)) continue;
    result.push(size);
    seen.add(key);
    if (result.length === 2) break;
  }
  return result;
}

function storefrontDiscountLabel(price, regular) {
  var discount = Math.floor((regular - price) * 100 / regular);
  return discount > 0 ? "−" + discount + "%" : "Promo";
}

function formatStorefrontDescription(text, escape) {
  var blocks = [];
  var active;
  text.split("\n").forEach(function(line) {
    line = line.trim();
    if (!line) {
      active = null;
      return;
    }
    var bullet = /^[•*–—-]\s+(.+)$/.exec(line);
    var type = bullet ? "ul" : (line.length <= 72 && line.endsWith(":") ? "h3" : "p");
    if (!active || type !== active.type || type === "h3") {
      active = { type: type, lines: [] };
      blocks.push(active);
    }
    active.lines.push(escape(bullet ? bullet[1] : line));
  });
  return blocks.map(function(block) {
    var content = block.type === "ul" ? "<li>" + block.lines.join("</li><li>") + "</li>" : block.lines.join("<br>");
    return "<" + block.type + ">" + content + "</" + block.type + ">";
  }).join("");
}

async function storefrontRpc(name, args, signal, keepalive) {
  var response = await fetch(SUPABASE_URL + "/rest/v1/rpc/" + name, {
    method: "POST",
    headers: { apikey: SUPABASE_ANON_KEY, "Content-Type": "application/json" },
    body: JSON.stringify(args),
    keepalive: !!keepalive,
    signal: signal || AbortSignal.timeout(12000)
  });
  var payload = await response.json();
  if (!response.ok) {
    var error = new Error(payload.message || "Não foi possível carregar a loja.");
    error.code = payload.code;
    throw error;
  }
  return payload;
}

function storefrontImageSize(url, size) {
  return url.indexOf("/api/storefront-image?") === 0 ? url + "&size=" + size : url;
}

function storefrontCatalogueMainMedia(product) {
  var rows = Array.isArray(product?.online_media) ? product.online_media : [];
  return rows.find(function(item) {
    return item && item.is_main && item.type === "image";
  }) || rows.find(function(item) {
    return item && item.type === "image";
  }) || rows[0] || null;
}

function storefrontProductMediaRows(product) {
  var rows = Array.isArray(product?.online_media) ? product.online_media : [];
  rows = rows.map(function(row, index) {
    return {
      url: String(row.url || row.media_url || "").trim(),
      type: row.type === "video" || row.media_type === "video" ? "video" : "image",
      is_main: !!row.is_main,
      sort_order: Number(row.sort_order || index) || 0
    };
  }).filter(function(row) {
    return !!row.url;
  }).sort(function(a, b) {
    if (a.is_main !== b.is_main) return a.is_main ? -1 : 1;
    return a.sort_order - b.sort_order;
  });
  if (!rows.length && product?.photo) {
    rows.push({ url: String(product.photo), type: "image", is_main: true, sort_order: 0 });
  }
  return rows;
}

function storefrontCartThumbnail(url) {
  url = String(url || "").trim();
  return url.length <= 2000 && /^(https?:\/\/|\/(?!\/))/i.test(url) ? storefrontImageSize(url, "thumb") : "";
}

function storefrontDeliveryZones(preferences) {
  var zones = preferences && preferences.delivery_zones;
  if (!Array.isArray(zones)) return [];
  return zones.filter(function(zone) {
    return zone && typeof zone.name === "string" && zone.name.trim() && zone.name.length <= 100;
  }).slice(0, 40).map(function(zone) {
    return {
      name: zone.name.trim(),
      fee: typeof zone.fee === "number" && zone.fee >= 0 && zone.fee <= 1000000000 ? zone.fee : null,
      eta: typeof zone.eta === "string" ? zone.eta.trim().slice(0, 80) : "",
      municipality: typeof zone.municipality === "string" ? zone.municipality.trim().slice(0,80) : "",
      aliases: (Array.isArray(zone.aliases) ? zone.aliases : []).filter(function(alias) {
        return typeof alias === "string" && alias.trim() && alias.trim().length <= 80;
      }).slice(0,12).map(function(alias) { return alias.trim(); })
    };
  });
}

function storefrontDeliveryZone(zones, area) {
  area = String(area || "").trim().toLowerCase();
  if (!area) return;
  var exact = zones.find(function(zone) { return zone.name.toLowerCase() === area; });
  if (exact) return exact;
  var key = storefrontDeliverySearchKey(area);
  var matching = zones.filter(function(zone) {
    return [zone.name].concat(zone.aliases || []).some(function(name) { return storefrontDeliverySearchKey(name) === key; });
  });
  if (matching.length === 1) return matching[0];
}

function storefrontDeliverySearchKey(text) {
  return String(text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().replace(/\s+/g," ").toLowerCase();
}

var storefrontImageObserver;

function storefrontObserveImages(container) {
  function loadImage(img) {
    var src = img.dataset.storefrontSrc;
    if (!src) return;
    img.src = src;
    delete img.dataset.storefrontSrc;
  }

  var images = container.querySelectorAll("img[data-storefront-src]");
  if (!("IntersectionObserver" in window)) {
    images.forEach(loadImage);
    return;
  }
  if (!storefrontImageObserver) {
    storefrontImageObserver = new IntersectionObserver(function(entries, observer) {
      entries.forEach(function(entry) {
        if (!entry.isIntersecting) return;
        observer.unobserve(entry.target);
        if (entry.target.isConnected) loadImage(entry.target);
      });
    }, { rootMargin: "160px 0px" });
  }
  storefrontImageObserver.disconnect();
  images.forEach(function(img) { storefrontImageObserver.observe(img); });
}

async function fetchStorefront(org, slug, productId, signal) {
  var args = { p_org_id: org || null, p_slug: org ? null : (slug || null) };
  var fallbackKey = "azul_storefront_legacy_until";
  var legacyUntil = 0;
  try { legacyUntil = Number(sessionStorage.getItem(fallbackKey)) || 0; } catch (error) {}
  if (legacyUntil > Date.now()) return storefrontRpc("get_online_store", args, signal);
  try {
    return await storefrontRpc("get_storefront_page", Object.assign({}, args, {
      p_product_id: productId || null
    }), signal);
  } catch (error) {
    if (error.code !== "PGRST202") throw error;
    try { sessionStorage.setItem(fallbackKey, String(Date.now() + 60000)); } catch (storageError) {}
    return storefrontRpc("get_online_store", args, signal);
  }
}

function storefrontCacheKey(org, slug, detail) {
  var storeKey = org ? "org:" + org : "slug:" + String(slug || "").toLowerCase();
  return detail ? "azul_storefront_v6:" + storeKey + ":detail" : "azul_storefront_v5:" + storeKey + ":catalogue";
}

function readStorefrontCache(org, slug, productId) {
  try {
    var state = JSON.parse(sessionStorage.getItem(storefrontCacheKey(org, slug, !!productId)) || "null");
    var ttl = productId ? 15000 : 120000;
    if (!state || state.productId !== (productId || null) || Date.now() - state.time > ttl) return null;
    var update = JSON.parse(localStorage.getItem("azul_online_store_updated") || "null");
    if (update && update.at > state.time &&
        (org ? String(update.organization_id) === org : String(update.slug).toLowerCase() === String(slug).toLowerCase())) {
      return null;
    }
    return state.data;
  } catch (error) {
    return null;
  }
}

function writeStorefrontCache(org, slug, productId, data) {
  try {
    var key = storefrontCacheKey(org, slug, !!productId);
    if (productId) {
      var product = (data.products || []).find(function(item) { return String(item.id) === productId; });
      if (!storefrontVariations(product).length) {
        sessionStorage.removeItem(key);
        return;
      }
    }
    sessionStorage.setItem(key, JSON.stringify({
      productId: productId || null, time: Date.now(), data: data
    }));
  } catch (error) {}
}

function clearStorefrontCache(org, slug) {
  try {
    sessionStorage.removeItem(storefrontCacheKey(org, slug, false));
    sessionStorage.removeItem(storefrontCacheKey(org, slug, true));
  } catch (error) {}
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { storefrontVariations, storefrontCatalogueMainMedia, storefrontProductMediaRows };
}
