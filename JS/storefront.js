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

function storefrontDiscountLabel(price, regular) {
  var discount = Math.floor((regular - price) * 100 / regular);
  return discount > 0 ? "−" + discount + "%" : "Promo";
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
    return { name: zone.name.trim(), fee: typeof zone.fee === "number" && zone.fee >= 0 && zone.fee <= 1000000000 ? zone.fee : null };
  });
}

function storefrontDeliveryZone(zones, area) {
  area = String(area || "").trim().toLowerCase();
  return zones.find(function(zone) { return zone.name.toLowerCase() === area; });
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
  module.exports = { storefrontVariations };
}
