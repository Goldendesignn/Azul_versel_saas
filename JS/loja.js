var shopStore = null;
var shopProducts = [];
var shopCart = [];
var shopCartOpen = false;
var shopHeroIndex = 0;
var shopHeroTimer = null;
var shopHeroTouchStartX = 0;
var shopCategories = [];
var shopActiveCategory = "";
var shopVisibleProductsCount = 4;
var shopRenderedFilter = "";
var shopUsesPagination = false;
var shopNextPage = null;
var shopCatalogueRequest = 0;
var shopPageLoading = false;
var shopCatalogueController = null;
var shopScrollObserver = null;
var shopKnownProducts = new Map();
var shopSearchDebounceTimer = null;
var shopLastFilteredTotal = 0;
var shopOrderPending = false;
var shopCheckoutTracked = false;
var shopLastAttempt = null;

function shopParam(name) {
  return new URLSearchParams(window.location.search).get(name) || "";
}

function getShopCartStorageKey() {
  var org = shopParam("org");
  var slug = shopParam("loja");
  return "azul_online_cart_" + (org ? "org_" + org : "slug_" + String(slug || "").toLowerCase());
}

function normalizeShopCartRows(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.map(function(row) {
    return {
      id: row.id || row.product_id || "",
      name: row.name || "",
      code: row.code || "",
      variation: row.variation || "",
      price: Number(row.price) || 0,
      qty: Number(row.qty || row.quantity) || 0
    };
  }).filter(function(row) {
    return row.id && row.qty > 0;
  });
}

function loadShopCartFromStorage() {
  try {
    shopCart = normalizeShopCartRows(JSON.parse(localStorage.getItem(getShopCartStorageKey()) || "[]"));
  } catch (e) {
    shopCart = [];
  }
}

function saveShopCartToStorage() {
  try {
    localStorage.setItem(getShopCartStorageKey(), JSON.stringify(shopCart.map(function(item) {
      return {
        id: item.id,
        product_id: item.id,
        name: item.name,
        code: item.code,
        variation: item.variation,
        price: Number(item.price) || 0,
        qty: Number(item.qty) || 0,
        quantity: Number(item.qty) || 0
      };
    })));
  } catch (e) {}
}

var shopMoneyFormatter = new Intl.NumberFormat("pt-AO", { maximumFractionDigits: 6 }); // avec les "var shop..." en haut du fichier

function shopMoney(value) {
  value = Number(value) || 0;
  return shopMoneyFormatter.format(value) + " Kz";
}

function getShopRegularPrice(product) {
  product = product || {};
  return Number(product.original_sale_price || product.regular_price || product.base_sale_price || product.sale_price || 0);
}

function isShopProductPromo(product) {
  var price = Number(product && product.sale_price) || 0;
  var regular = getShopRegularPrice(product);
  return !!(product && product.promo_active && price > 0 && regular > price);
}

function renderShopProductPrice(product) {
  var price = Number(product && product.sale_price) || 0;
  if (!isShopProductPromo(product)) {
    return '<div class="shop-product-price">' + shopMoney(price) + '</div>';
  }
  var regular = getShopRegularPrice(product);
  var save = regular - price;
  return '<div class="shop-product-price-row">' +
    '<span class="shop-product-old-price">' + shopMoney(regular) + '</span>' +
    '<div class="shop-product-price">' + shopMoney(price) + '</div>' +
    '<span class="shop-product-save">' + (product.promo_label ? shopEscape(product.promo_label) : 'Poupa ' + shopMoney(save)) + '</span>' +
  '</div>';
}

function shopEscape(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function normalizeShopSearchText(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function normalizeShopPhone(value) {
  return String(value || "").replace(/[^\d]/g, "");
}

function normalizeShopColor(value) {
  var color = String(value || "").trim();
  return /^#[0-9a-f]{6}$/i.test(color) ? color : "#0b3d91";
}

function darkenShopColor(hex) {
  var color = normalizeShopColor(hex).slice(1);
  var parts = [0, 2, 4].map(function(start) {
    return Math.max(0, Math.round(parseInt(color.slice(start, start + 2), 16) * 0.62));
  });
  return "#" + parts.map(function(part) {
    return part.toString(16).padStart(2, "0");
  }).join("");
}

function getShopFontFamily(value) {
  var font = String(value || "").trim();
  var allowed = [
    "Arial, Helvetica, sans-serif",
    "Inter, Arial, sans-serif",
    "Verdana, Geneva, sans-serif",
    "Georgia, serif",
    "Trebuchet MS, Arial, sans-serif"
  ];
  return allowed.indexOf(font) >= 0 ? font : allowed[0];
}

function getShopIdentityKey() {
  var org = shopParam("org");
  var slug = shopParam("loja");
  if (org) return "org:" + org;
  if (slug) return "slug:" + slug.toLowerCase();
  return "";
}

function getShopThemeCacheKey() {
  var key = getShopIdentityKey();
  return key ? "azul_shop_theme_" + key : "";
}
function saveShopThemeCache(store) {
  var key = getShopThemeCacheKey();
  if (!key || !store) return;

  try {
    localStorage.setItem(key, JSON.stringify({
      store_name: store.store_name || "Loja Azul",
      hero_title: store.hero_title || "Escolha os produtos",
      hero_slides: normalizeShopHeroSlides(store.hero_slides),
      welcome_message: store.welcome_message || "",
      theme_color: normalizeShopColor(store.theme_color),
      font_family: getShopFontFamily(store.font_family),
      logo_url: String(store.logo_url || "").trim(),
      facebook_pixel_id: String(store.facebook_pixel_id || "").trim(),
      cached_at: Date.now()
    }));
  } catch (e) {}
}

function readShopThemeCache() {
  var key = getShopThemeCacheKey();
  if (!key) return null;

  try {
    return JSON.parse(localStorage.getItem(key) || "null");
  } catch (e) {
    return null;
  }
}

function normalizeShopHeroSlides(value) {
  var rows = Array.isArray(value) ? value : [];
  return rows.slice(0, 10).filter(function(row) {
    return row && String(row.image_url || "").trim();
  }).map(function(row) {
    return {
      image_url: String(row.image_url || "").trim(),
      title: String(row.title || "").trim(),
      subtitle: String(row.subtitle || "").trim(),
      button_label: String(row.button_label || "").trim()
    };
  });
}

function stopShopHeroAutoplay() {
  if (!shopHeroTimer) return;
  clearInterval(shopHeroTimer);
  shopHeroTimer = null;
}

function startShopHeroAutoplay() {
  stopShopHeroAutoplay();
  var slides = document.querySelectorAll(".shop-hero-slide");
  var reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (slides.length < 2 || reduceMotion || document.hidden) return;
  shopHeroTimer = setInterval(function() {
    showShopHeroSlide(shopHeroIndex + 1);
  }, 5500);
}

function showShopHeroSlide(index, restart) {
  var slides = document.querySelectorAll(".shop-hero-slide");
  var dots = document.querySelectorAll(".shop-hero-dot");
  if (!slides.length) return;

  shopHeroIndex = (Number(index) + slides.length) % slides.length;
  var image = slides[shopHeroIndex].querySelector("img[data-src]");
  if (image) {
    image.src = image.dataset.src;
    image.removeAttribute("data-src");
  }
  slides.forEach(function(slide, slideIndex) {
    var active = slideIndex === shopHeroIndex;
    slide.classList.toggle("is-active", active);
    slide.setAttribute("aria-hidden", active ? "false" : "true");
  });
  dots.forEach(function(dot, dotIndex) {
    var active = dotIndex === shopHeroIndex;
    dot.classList.toggle("is-active", active);
    dot.setAttribute("aria-current", active ? "true" : "false");
  });
  if (restart) startShopHeroAutoplay();
}

function scrollToShopProducts() {
  var products = document.getElementById("shopProducts");
  if (products) products.scrollIntoView({ behavior: "smooth", block: "start" });
}

function renderShopHero(store) {
  var track = document.getElementById("shopHeroTrack");
  var dots = document.getElementById("shopHeroDots");
  var prev = document.getElementById("shopHeroPrev");
  var next = document.getElementById("shopHeroNext");
  if (!track || !dots) return;

  var slides = normalizeShopHeroSlides(store && store.hero_slides);
  var fallbackTitle = shopEscape(store.hero_title || "Escolha os produtos");
  var fallbackMessage = shopEscape(store.welcome_message || "Adiciona produtos ao carrinho e envia o pedido pelo WhatsApp.");
  var hero = document.getElementById("shopHero");
  if (hero) hero.classList.toggle("is-fallback", !slides.length);

  if (!slides.length) {
    track.innerHTML =
      '<article class="shop-hero-slide is-active shop-hero-fallback" aria-hidden="false">' +
        '<div class="shop-hero-content">' +
          '<span>Compra pelo WhatsApp</span>' +
          '<h1 id="shopHeroTitle">' + fallbackTitle + '</h1>' +
          '<p id="shopWelcome">' + fallbackMessage + '</p>' +
        '</div>' +
      '</article>';
  } else {
    track.innerHTML = slides.map(function(slide, index) {
      var title = shopEscape(slide.title || store.hero_title || "Escolha os produtos");
      var subtitle = shopEscape(slide.subtitle || store.welcome_message || "");
      var button = shopEscape(slide.button_label || "Ver produtos");
      return '<article class="shop-hero-slide' + (index === 0 ? ' is-active' : '') + '" aria-hidden="' + (index === 0 ? 'false' : 'true') + '">' +
        '<img ' + (index === 0 ? 'src="' : 'data-src="') + shopEscape(storefrontImageSize(slide.image_url, shopHasLimitedConnection() ? "main" : "large")) + '" alt="" decoding="async"' +
          (index === 0 ? (shopHasLimitedConnection() ? ' fetchpriority="low"' : ' fetchpriority="high"') : '') + '>' +
        '<div class="shop-hero-shade"></div>' +
        '<div class="shop-hero-content">' +
          '<span>Compra pelo WhatsApp</span>' +
          '<h1>' + title + '</h1>' +
          (subtitle ? '<p>' + subtitle + '</p>' : '') +
          '<button type="button" class="shop-hero-cta" onclick="scrollToShopProducts()">' + button + '</button>' +
        '</div>' +
      '</article>';
    }).join("");
  }

  dots.innerHTML = slides.length > 1 ? slides.map(function(_, index) {
    return '<button type="button" class="shop-hero-dot' + (index === 0 ? ' is-active' : '') + '" onclick="showShopHeroSlide(' + index + ', true)" aria-label="Ver imagem ' + (index + 1) + '" aria-current="' + (index === 0 ? 'true' : 'false') + '"></button>';
  }).join("") : "";

  if (prev) prev.hidden = slides.length < 2;
  if (next) next.hidden = slides.length < 2;
  shopHeroIndex = 0;
  startShopHeroAutoplay();
}

function applyShopBranding(store, saveCache) {
  store = store || {};
  var name = store.store_name || "Loja Azul";
  var hero = store.hero_title || "Escolha os produtos";
  var welcome = store.welcome_message || "Adiciona produtos ao carrinho e envia o pedido pelo WhatsApp.";
  var themeColor = normalizeShopColor(store.theme_color);
  var fontFamily = getShopFontFamily(store.font_family);
  var logoUrl = String(store.logo_url || "").trim() || "Assets/icon-192.png";

  document.title = name;
  document.documentElement.style.setProperty("--blue", themeColor);
  document.documentElement.style.setProperty("--blue2", darkenShopColor(themeColor));
  document.documentElement.style.setProperty("--shop-font-family", fontFamily);

  var themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) themeMeta.setAttribute("content", themeColor);
 

  var shopName = document.getElementById("shopName");

  if (shopName) shopName.textContent = name;
  renderShopHero(Object.assign({}, store, {
    hero_title: hero,
    welcome_message: welcome
  }));

  document.querySelectorAll(".shop-brand img").forEach(function(img) {
    img.src = logoUrl;
  });

  if (saveCache) saveShopThemeCache(store);
}

function applyCachedShopBranding() {
  var cached = readShopThemeCache();
  if (cached && cached.theme_color) {
    applyShopBranding(cached, false);
  }
}

function getShopInputValue(id) {
  var el = document.getElementById(id);
  return String(el ? el.value : "").trim();
}

function setShopFormError(message, targetId) {
  var error = document.getElementById("shopFormError");
  var fields = ["shopCustomerName", "shopCustomerPhone", "shopCustomerAddress"];

  fields.forEach(function(id) {
    var el = document.getElementById(id);
    if (!el) return;
    el.classList.toggle("is-invalid", id === targetId);
    el.setAttribute("aria-invalid", id === targetId ? "true" : "false");
    if (id === targetId) el.setAttribute("aria-describedby", "shopFormError");
    else el.removeAttribute("aria-describedby");
  });

  if (error) error.textContent = message || "";

  if (targetId) {
    var target = document.getElementById(targetId);
    if (target) {
      openShopCart();
      setTimeout(function() { target.focus(); }, 180);
    }
  }
}

function getShopCustomerData() {
  var name = getShopInputValue("shopCustomerName");
  var phoneRaw = getShopInputValue("shopCustomerPhone");
  var phone = normalizeShopPhone(phoneRaw);
  var address = getShopInputValue("shopCustomerAddress");

  if (!name) {
    setShopFormError("Informe o seu nome para enviar o pedido.", "shopCustomerName");
    return null;
  }

  if (!/^[+0-9 ().-]{8,32}$/.test(phoneRaw) || phone.length < 8 || phone.length > 15) {
    setShopFormError("Informe um numero WhatsApp valido.", "shopCustomerPhone");
    return null;
  }

  if (!address) {
    setShopFormError("Informe o endereco de entrega.", "shopCustomerAddress");
    return null;
  }

  setShopFormError("", "");

  return {
    name: name,
    phone: phoneRaw,
    address: address
  };
}

function productSearchText(product) {
  return normalizeShopSearchText([
    product.name,
    product.base_name,
    product.category,
    product.base_category,
    product.code,
    product.description,
    product.promo_label,
    product.variation,
    Array.isArray(product.variations) ? product.variations.join(" ") : product.variations
  ].map(function(value) {
    if (value && typeof value === "object") return JSON.stringify(value).toLowerCase();
    return String(value || "").toLowerCase();
  }).join(" "));
}

function getShopStockStatus(product) {
  var stock = Number(product && product.stock_shop) || 0;
  if (stock <= 0) {
    return { className: "is-out", label: "Esgotado", text: "Produto sem stock" };
  }
  if (shopStore && shopStore.show_stock && stock > 0 && stock <= 3) {
    return { className: "is-low", label: "Poucas unidades", text: stock + " disponivel" };
  }
  if (shopStore && shopStore.show_stock) {
    return { className: "is-available", label: "Disponivel", text: stock + " disponiveis" };
  }
  return { className: "is-available", label: "Disponivel", text: "Disponível para encomenda" };
}

function getShopProductMainMedia(product) {
  var rows = Array.isArray(product && product.online_media) ? product.online_media : [];
  return rows.find(function(item) {
    return item && item.is_main && item.type === "image";
  }) || rows.find(function(item) {
    return item && item.type === "image";
  }) || rows[0] || null;
}

function renderShopProductMedia(product, name, index) {
  var media = getShopProductMainMedia(product);
  var url = media && media.url ? String(media.url).trim() : String(product.photo || "").trim();
  var eager = index === 0 && (shopHasLimitedConnection() || !normalizeShopHeroSlides(shopStore.hero_slides).length);
  if (media && media.type === "video" && url) {
    return '<div class="shop-product-image" style="aspect-ratio:1/1"><video src="' + shopEscape(url) + '" muted playsinline loop preload="none"></video></div>';
  }
  if (url) {
    return '<div class="shop-product-image" style="aspect-ratio:1/1"><img ' + (eager ? 'src="' : 'data-storefront-src="') +
      shopEscape(storefrontImageSize(url, "card")) + '" alt="' + name + '" ' +
      (eager ? 'loading="eager" fetchpriority="high"' : 'loading="lazy" fetchpriority="low"') + ' decoding="async"></div>';
  }
  return '<div class="shop-product-image" style="aspect-ratio:1/1">' + shopEscape(String(product.name || "A").charAt(0).toUpperCase()) + '</div>';
}

function normalizeShopCategory(value) {
  return String(value || "").trim().toLocaleLowerCase("pt");
}

function buildShopCategories() {
  var byKey = {};

  (shopProducts || []).forEach(function(product) {
    var label = String(product.category || "").trim() || "Sem categoria";
    var key = normalizeShopCategory(label);
    if (!byKey[key]) {
      byKey[key] = {
        key: key,
        label: label,
        count: 0
      };
    }
    byKey[key].count += 1;
  });

  shopCategories = Object.keys(byKey).map(function(key) {
    return byKey[key];
  }).sort(function(a, b) {
    return a.label.localeCompare(b.label, "pt", { sensitivity: "base" });
  });

  if (shopActiveCategory && !byKey[shopActiveCategory]) {
    shopActiveCategory = "";
  }
}

function renderShopCategories() {
  var track = document.getElementById("shopCategoryTrack");
  if (!track) return;

  if (!shopUsesPagination) buildShopCategories();
  var rows = [{
    key: "",
    label: "Todos",
    count: shopCategories.reduce(function(total, category) { return total + Number(category.count); }, 0)
  }].concat(shopCategories);

  track.innerHTML = rows.map(function(category, index) {
    var active = category.key === shopActiveCategory;
    return '<button type="button" class="shop-category-chip' + (active ? ' is-active' : '') + '"' +
      ' onclick="selectShopCategory(' + index + ', this)"' +
      ' aria-pressed="' + (active ? 'true' : 'false') + '">' +
        '<span>' + shopEscape(category.label) + '</span>' +
        '<small>' + category.count + '</small>' +
      '</button>';
  }).join("");
}

function selectShopCategory(index, button) {
  var rows = [{
    key: "",
    label: "Todos",
    count: shopCategories.reduce(function(total, category) { return total + Number(category.count); }, 0)
  }].concat(shopCategories);
  var selected = rows[Number(index)] || rows[0];
  shopActiveCategory = selected.key;

  document.querySelectorAll(".shop-category-chip").forEach(function(chip) {
    var active = chip === button;
    chip.classList.toggle("is-active", active);
    chip.setAttribute("aria-pressed", active ? "true" : "false");
  });

  if (button && typeof button.scrollIntoView === "function") {
    button.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
  }
  refreshShopFilters();
}

function scrollShopCategories(direction) {
  var track = document.getElementById("shopCategoryTrack");
  if (!track) return;
  track.scrollBy({
    left: Number(direction || 1) * Math.max(220, track.clientWidth * .72),
    behavior: "smooth"
  });
}

function findShopProduct(id) {
  return shopKnownProducts.get(String(id));
}

function getShopCartQty(id) {
  return shopCart.reduce(function(quantity, row) {
    return quantity + (String(row.id) === String(id) ? row.qty : 0);
  }, 0);
}

function prepareShopProducts(products) {
  products.forEach(function(product) {
    product._searchText = productSearchText(product);
  });
  return products;
}

function shopHasLimitedConnection() {
  var connection = navigator.connection;
  return !!(connection && (connection.saveData || /^(slow-2g|2g|3g)$/.test(connection.effectiveType)));
}

async function fetchShopCatalogue(query, category, cursor, signal) {
  var org = shopParam("org");
  var slug = shopParam("loja");
  var limited = shopHasLimitedConnection();
  var pageSize = cursor ? (limited ? 4 : 8) : (limited ? 2 : 4);
  var fallbackKey = "azul_storefront_catalogue_legacy_until";
  var legacyUntil = 0;
  try { legacyUntil = Number(sessionStorage.getItem(fallbackKey)) || 0; } catch (error) {}

  if (legacyUntil <= Date.now()) {
    try {
      return await storefrontRpc("get_storefront_catalogue", {
        p_org_id: org || null, p_slug: org ? null : (slug || null),
        p_limit: pageSize, p_query: query, p_category: category,
        p_after_name: cursor ? cursor.name : null, p_after_id: cursor ? cursor.id : null
      }, signal);
    } catch (error) {
      if (error.code !== "PGRST202") throw error;
      try { sessionStorage.setItem(fallbackKey, String(Date.now() + 60000)); } catch (storageError) {}
    }
  }
  if (signal.aborted) throw signal.reason;
  return fetchStorefront(org, slug, null, signal);
}

function shopSearchQuery() {
  var input = document.getElementById("shopSearch");
  return normalizeShopSearchText(input ? input.value.trim() : "");
}

function shopFilterKey() {
  return JSON.stringify([shopActiveCategory, shopSearchQuery()]);
}

async function loadShop(useCache) {
  var org = shopParam("org");
  var slug = shopParam("loja");
  var container = document.getElementById("shopProducts");
  if (!org && !slug) {
    container.innerHTML = '<div class="shop-empty">Link da loja inválido.</div>';
    return;
  }

  var query = shopSearchQuery();
  var category = shopActiveCategory;
  var filter = shopFilterKey();
  var request = ++shopCatalogueRequest;
  if (shopCatalogueController) shopCatalogueController.abort();
  shopCatalogueController = new AbortController();
  var controller = shopCatalogueController;
  var timer = setTimeout(function() { controller.abort(); }, 12000);
  var cachedData = useCache && !query && !category && readStorefrontCache(org, slug);
  shopPageLoading = true;
  if (cachedData) {
    applyShopPayload(cachedData, filter);
  } else if (filter !== shopRenderedFilter || !shopStore) {
    shopRenderedFilter = "";
    container.innerHTML = '<div class="shop-empty" role="status">A carregar produtos…</div>';
  }

  try {
    var data = useCache && !query && !category ? await window.azulStorefrontStart : null;
    if (!data) data = await fetchShopCatalogue(query, category, null, controller.signal);
    if (request !== shopCatalogueRequest || filter !== shopFilterKey()) return;
    if (!data.ok) {
      clearStorefrontCache(org, slug);
      shopStore = null;
      shopProducts = [];
      shopNextPage = null;
      container.innerHTML = '<div class="shop-empty">Loja indisponível.</div>';
      renderShopCart();
      return;
    }

    if (!query && !category) writeStorefrontCache(org, slug, null, data);
    applyShopPayload(data, filter);
  } catch (error) {
    if (request !== shopCatalogueRequest || filter !== shopFilterKey()) return;
    console.error("Erro loja:", error);
    if (!cachedData) container.innerHTML =
      '<div class="shop-empty" role="status">Erro ao carregar os produtos.</div>' +
      '<button type="button" class="shop-load-more-btn" onclick="loadShop()">Tentar novamente</button>';
  } finally {
    clearTimeout(timer);
    if (request === shopCatalogueRequest) {
      shopCatalogueController = null;
      shopPageLoading = false;
      observeShopLoadMore();
    }
  }
}

function applyShopPayload(data, filter) {
  var previousStore = shopStore;
  shopStore = data.store || {};
  shopUsesPagination = Array.isArray(data.categories);
  shopNextPage = data.next_cursor || null;
  shopProducts = shopUsesPagination ? data.products : prepareShopProducts(data.products || []);
  shopProducts.forEach(function(product) { shopKnownProducts.set(String(product.id), product); });
  if (shopUsesPagination) shopCategories = data.categories;
  shopVisibleProductsCount = 4;
  shopRenderedFilter = filter;
  if (!previousStore) loadShopCartFromStorage();
  if (!previousStore || JSON.stringify(previousStore) !== JSON.stringify(shopStore)) {
    applyShopBranding(shopStore, true);
  }
  renderShopCategories();
  renderShopProducts();
  renderShopCart();
  storefrontMeta.activate(shopStore);
  if (!shopCartOpen && shopParam("cart") === "open") {
    openShopCart();
    var field = document.getElementById("shopCustomerName");
    if (field && shopParam("checkout") === "1") field.focus();
  }
}

function openShopProduct(id, chooseSize) {
  var url = new URL("produto.html", window.location.href);
  var org = shopParam("org");
  var slug = shopParam("loja");
  if (org) url.searchParams.set("org", org);
  if (slug) url.searchParams.set("loja", slug);
  url.searchParams.set("produto", id);
  if (chooseSize) url.hash = "tamanhos";
  window.location.href = url.toString();
}

function renderShopProducts(append, startIndex) {
  var container = document.getElementById("shopProducts");
  if (!container) return;

  var q = shopSearchQuery();
  var list = shopUsesPagination ? shopProducts : shopProducts.filter(function(product) {
    var category = normalizeShopCategory(product.category || "Sem categoria");
    var matchesCategory = !shopActiveCategory || category === shopActiveCategory;
    return matchesCategory && (!q || (product._searchText || productSearchText(product)).indexOf(q) >= 0);
  });

  shopLastFilteredTotal = list.length;
  if (!list.length) {
    container.innerHTML = '<div class="shop-empty">Nenhum produto encontrado.</div>';
    return;
  }

  startIndex = append ? startIndex : 0;
  var visibleCount = shopUsesPagination ? list.length : shopVisibleProductsCount;
  var sliceToRender = list.slice(startIndex, visibleCount);
  var html = sliceToRender.map(function(product, i) {
    var globalIndex = startIndex + i;
    var id = shopEscape(product.id);
    var name = shopEscape(product.name || "");
    var category = shopEscape(product.category || "Produto");
    var status = getShopStockStatus(product);
    var isOut = status.className === "is-out";
    var variations = storefrontVariations(product);
    var image = renderShopProductMedia(product, name, globalIndex);

    return '<article class="shop-product-card' + (isOut ? ' is-out' : '') + '" role="link" tabindex="0" onclick="openShopProduct(\'' + id + '\')" onkeydown="if(event.target===this&&(event.key===\'Enter\'||event.key===\' \')){event.preventDefault();openShopProduct(\'' + id + '\')}">' +
      '<div class="shop-product-media-wrap">' +
        image +
        (isShopProductPromo(product) ? '<span class="shop-promo-badge">Promo</span>' : '') +
        '<span class="shop-stock-badge ' + status.className + '">' + shopEscape(status.label) + '</span>' +
      '</div>' +
      '<div class="shop-product-info">' +
        '<strong title="' + name + '">' + name + '</strong>' +
        '<small title="' + category + '">' + category + '</small>' +
        '<span class="shop-product-stock-text">' + shopEscape(status.text) + '</span>' +
        renderShopProductPrice(product) +
        (isOut ? '' : renderStorefrontCardVariations(variations, shopEscape)) +
      '</div>' +
      '<div class="shop-product-actions">' +
        '<button type="button" class="shop-add-card-btn" onclick="event.stopPropagation(); addShopProduct(\'' + id + '\')" ' + (isOut ? 'disabled' : '') + '>' + (isOut ? 'Esgotado' : variations.length ? 'Escolher tamanho' : 'Adicionar') + '</button>' +
        '<button type="button" class="shop-view-btn" onclick="event.stopPropagation(); openShopProduct(\'' + id + '\')" aria-label="Ver detalhes de ' + name + '">Ver produto <span aria-hidden="true">&rarr;</span></button>' +
      '</div>' +
    '</article>';
  }).join("");

  if (append) {
    var oldBtn = container.querySelector(".shop-load-more-btn");
    if (oldBtn) oldBtn.remove();
    container.insertAdjacentHTML("beforeend", html);
  } else {
    container.innerHTML = html;
  }

  storefrontObserveImages(container);
  if (shopUsesPagination ? !!shopNextPage : list.length > visibleCount) {
    container.insertAdjacentHTML("beforeend",
      '<button type="button" class="shop-load-more-btn" data-shop-more onclick="loadMoreShopProducts()">Carregar mais produtos</button>');
  }
  if (!shopPageLoading) observeShopLoadMore();
}

async function loadMoreShopProducts() {
  if (shopPageLoading || shopFilterKey() !== shopRenderedFilter) return;
  if (!shopUsesPagination) {
    var previousCount = shopVisibleProductsCount;
    if (previousCount >= shopLastFilteredTotal) return;
    shopVisibleProductsCount += 8;
    renderShopProducts(true, previousCount);
    return;
  }
  if (!shopNextPage) return;

  var button = document.querySelector("[data-shop-more]");
  var request = shopCatalogueRequest;
  var cursor = shopNextPage;
  var filter = shopRenderedFilter;
  var appended = false;
  var controller = new AbortController();
  shopCatalogueController = controller;
  var timer = setTimeout(function() { controller.abort(); }, 12000);
  shopPageLoading = true;
  if (shopScrollObserver) shopScrollObserver.disconnect();
  if (button) {
    button.disabled = true;
    button.textContent = "A carregar…";
  }

  try {
    var data = await fetchShopCatalogue(shopSearchQuery(), shopActiveCategory, cursor, controller.signal);
    if (request !== shopCatalogueRequest || filter !== shopFilterKey()) return;
    if (!data.ok || !Object.prototype.hasOwnProperty.call(data, "next_cursor")) {
      throw new Error("Catálogo indisponível.");
    }

    var currentIds = new Set(shopProducts.map(function(product) { return String(product.id); }));
    var firstNewIndex = shopProducts.length;
    data.products.forEach(function(product) {
      var id = String(product.id);
      if (currentIds.has(id)) return;
      currentIds.add(id);
      shopKnownProducts.set(id, product);
      shopProducts.push(product);
    });
    shopNextPage = data.next_cursor;
    renderShopProducts(true, firstNewIndex);
    appended = true;
  } catch (error) {
    if (request !== shopCatalogueRequest || filter !== shopFilterKey()) return;
    console.error("Erro ao carregar mais produtos:", error);
    if (button) {
      button.disabled = false;
      button.textContent = "Tentar carregar mais";
    }
  } finally {
    clearTimeout(timer);
    if (request === shopCatalogueRequest) {
      shopCatalogueController = null;
      shopPageLoading = false;
      if (appended) observeShopLoadMore();
    }
  }
}

function observeShopLoadMore() {
  if (!shopScrollObserver) return;
  shopScrollObserver.disconnect();
  var button = document.querySelector("[data-shop-more]");
  if (button) shopScrollObserver.observe(button);
}

function initShopInfiniteScroll() {
  if (!("IntersectionObserver" in window)) return;
  shopScrollObserver = new IntersectionObserver(function(entries) {
    if (entries.some(function(entry) { return entry.isIntersecting; })) loadMoreShopProducts();
  }, { rootMargin: shopHasLimitedConnection() ? "0px 0px 120px 0px" : "0px 0px 240px 0px" });
}

function getTempQty(id) {
  var el = document.getElementById("shop-qty-" + id);
  return Math.max(1, Number(el ? el.textContent : 1) || 1);
}

function changeShopQty(id, delta) {
  var el = document.getElementById("shop-qty-" + id);
  if (!el) return;
  var product = findShopProduct(id);
  var next = Math.max(1, getTempQty(id) + delta);

  if (product && shopStore && shopStore.show_stock) {
    var stock = Number(product.stock_shop) || 0;
    if (stock > 0) next = Math.min(stock, next);
  }

  el.textContent = String(next);
}

function addShopProduct(id) {
  if (shopOrderPending) return;
  var product = findShopProduct(id);
  if (!product) return;
  if (storefrontVariations(product).length) {
    openShopProduct(id, true);
    return;
  }

  var qty = getTempQty(id);
  var stock = Number(product.stock_shop) || 0;

  if (getShopCartQty(id) + qty > stock) {
    openShopCart();
    setShopFormError(stock > 0 ? "Stock disponível: " + stock + " unidade(s)." : "Produto esgotado.");
    return;
  }

  var existing = shopCart.find(function(item) {
    return String(item.id) === String(id) && !item.variation;
  });

  if (existing) {
    existing.qty += qty;
  } else {
    shopCart.push({
      id: product.id,
      name: product.name || "",
      code: product.code || "",
      variation: "",
      price: Number(product.sale_price) || 0,
      qty: qty
    });
  }

  var qtyEl = document.getElementById("shop-qty-" + id);
  if (qtyEl) qtyEl.textContent = "1";
  renderShopCart();
  flashShopCartSummary();
  storefrontMeta.track("AddToCart", storefrontMeta.commerce([
    { id: product.id, qty: qty, price: product.sale_price }
  ], Number(product.sale_price) * qty));
}

function clearShopCart() {
  if (shopOrderPending) return;
  shopCart = [];
  renderShopCart();
}

function removeShopCartItem(index) {
  if (shopOrderPending) return;
  shopCart.splice(index, 1);
  renderShopCart();
}

function changeShopCartItemQty(index, delta) {
  if (shopOrderPending) return;
  var item = shopCart[index];
  if (!item) return;
  var nextQty = item.qty + delta;
  if (nextQty <= 0) {
    removeShopCartItem(index);
    return;
  }

  var product = findShopProduct(item.id);
  if (delta > 0 && product && getShopCartQty(item.id) + delta > Number(product.stock_shop || 0)) {
    setShopFormError(shopStore.show_stock
      ? "Stock disponível: " + Math.max(Number(product.stock_shop) || 0, 0) + " unidade(s)."
      : "Não há stock para aumentar a quantidade.");
    return;
  }

  item.qty = nextQty;
  renderShopCart();
}

function flashShopCartSummary() {
  var cart = document.getElementById("shopCart");
  if (!cart) return;
  cart.classList.remove("has-new-item");
  void cart.offsetWidth;
  cart.classList.add("has-new-item");
  setTimeout(function() {
    cart.classList.remove("has-new-item");
  }, 750);
}

function getShopCartTotal() {
  return shopCart.reduce(function(sum, item) {
    return sum + ((Number(item.price) || 0) * (Number(item.qty) || 0));
  }, 0);
}

function renderShopCart() {
  var list = document.getElementById("shopCartList");
  var count = document.getElementById("shopCartCount");
  var mobileCount = document.getElementById("shopMobileCartCount");
  var mobileTotal = document.getElementById("shopMobileCartTotal");
  var total = document.getElementById("shopCartTotal");
  var btn = document.getElementById("shopWhatsappBtn");

  var qty = shopCart.reduce(function(sum, item) {
    return sum + (Number(item.qty) || 0);
  }, 0);

  saveShopCartToStorage();

  if (count) count.textContent = String(qty);
  if (mobileCount) mobileCount.textContent = qty + (qty === 1 ? " produto" : " produtos");
  if (mobileTotal) mobileTotal.textContent = shopMoney(getShopCartTotal());
  if (total) total.textContent = shopMoney(getShopCartTotal());
  if (btn) btn.disabled = shopOrderPending || !shopStore || !shopCart.length;

  if (!list) return;

  if (!shopCart.length) {
    list.innerHTML = '<div class="shop-empty">Nenhum produto no carrinho.</div>';
    return;
  }

  list.innerHTML = shopCart.map(function(item, index) {
    var meta = [item.code, item.variation].filter(Boolean).join(" | ");
    return '<div class="shop-cart-item">' +
      '<div class="shop-cart-item-main">' +
        '<strong title="' + shopEscape(item.name) + '">' + shopEscape(item.name) + '</strong>' +
        '<small>' + (meta ? shopEscape(meta) + ' | ' : '') + shopMoney(item.price) + '</small>' +
      '</div>' +
      '<span class="shop-cart-item-total">' + shopMoney(item.qty * item.price) + '</span>' +
      '<div class="shop-cart-item-actions" aria-label="Quantidade de ' + shopEscape(item.name) + '">' +
        '<button type="button" onclick="changeShopCartItemQty(' + index + ', -1)" aria-label="Diminuir">-</button>' +
        '<strong>' + item.qty + '</strong>' +
        '<button type="button" onclick="changeShopCartItemQty(' + index + ', 1)" aria-label="Aumentar">+</button>' +
        '<button type="button" class="shop-cart-remove" onclick="removeShopCartItem(' + index + ')">Remover</button>' +
      '</div>' +
    '</div>';
  }).join("");
}

function makeShopCheckoutItems() {
  return shopCart.map(function(item) {
    return {
      product_id: String(item.id),
      variation: String(item.variation || "").trim(),
      quantity: item.qty,
      expected_price: item.price
    };
  });
}

async function getShopRequestId(org, customer, items) {
  var input = new TextEncoder().encode(JSON.stringify([org, customer, items]));
  var digest = await crypto.subtle.digest("SHA-256", input);
  var fingerprint = Array.from(new Uint8Array(digest), function(byte) {
    return byte.toString(16).padStart(2, "0");
  }).join("");
  var key = "azul_checkout_request_" + org;
  var attempt = shopLastAttempt;

  try {
    attempt = JSON.parse(sessionStorage.getItem(key) || "null") || attempt;
  } catch (e) {}

  if (!attempt || attempt.fingerprint !== fingerprint) {
    attempt = { fingerprint: fingerprint, id: crypto.randomUUID() };
    try {
      sessionStorage.setItem(key, JSON.stringify(attempt));
    } catch (e) {}
  }

  shopLastAttempt = attempt;
  return attempt.id;
}

function showShopCartChanges(changes) {
  var updatedPrice = false;
  var messages = changes.map(function(change) {
    var row = shopCart.find(function(item) {
      return String(item.id) === String(change.product_id) &&
        String(item.variation || "").trim() === change.variation;
    });
    var name = row ? row.name + (row.variation ? " (" + row.variation + ")" : "") : "Produto";
    if (change.reason === "price" && row) {
      var oldPrice = row.price;
      row.price = Number(change.unit_price);
      updatedPrice = true;
      return name + ": preço atualizado de " + shopMoney(oldPrice) + " para " + shopMoney(row.price) + ".";
    }
    if (change.reason === "stock") {
      return name + (shopStore.show_stock ? ": stock disponível de " + change.stock + " unidade(s)." : ": quantidade indisponível.")
        + " Ajuste ou retire o produto.";
    }
    if (change.reason === "variation") {
      return name + ": opção indisponível. Retire esta opção e escolha outra na ficha do produto.";
    }
    return name + ": indisponível. Retire o produto do carrinho.";
  });

  if (updatedPrice) {
    renderShopCart();
    messages.push("Confira o novo total antes de confirmar.");
  }
  setShopFormError(messages.join(" "));
}

function showShopOrder(order, phone) {
  var confirmation = document.getElementById("shopOrderConfirmation");
  var receipt = document.getElementById("shopOrderReceipt");
  var link = document.getElementById("shopOrderWhatsApp");
  receipt.textContent = "Encomenda " + order.order_number + " registada. Total: "
    + shopMoney(order.total) + ". Abra o WhatsApp para enviar a mensagem à loja.";
  link.href = "https://wa.me/" + phone + "?text=" + encodeURIComponent(order.whatsapp_message);
  confirmation.hidden = false;
  receipt.focus();
}

function trackShopCheckoutStart() {
  if (shopCheckoutTracked || !shopCart.length) return;
  shopCheckoutTracked = storefrontMeta.track("InitiateCheckout", storefrontMeta.commerce(shopCart, getShopCartTotal()));
}

async function submitShopCheckout(event) {
  event.preventDefault();
  if (shopOrderPending || !shopStore || !shopCart.length) return;

  var customer = getShopCustomerData();
  if (!customer) return;

  var phone = normalizeShopPhone(shopStore.whatsapp_phone);
  var org = shopStore.organization_id;
  if (!/^[0-9]{8,15}$/.test(phone) || !org) {
    setShopFormError("Número WhatsApp da loja indisponível.");
    return;
  }

  var items = makeShopCheckoutItems();
  var button = document.getElementById("shopWhatsappBtn");
  var timeout = new AbortController();
  var timer = setTimeout(function() { timeout.abort(); }, 15000);
  shopOrderPending = true;
  button.disabled = true;
  button.textContent = "A registar encomenda…";

  try {
    var requestId = await getShopRequestId(org, customer, items);
    var args = {
      p_org_id: org,
      p_request_id: requestId,
      p_customer_name: customer.name,
      p_customer_phone: customer.phone,
      p_customer_address: customer.address,
      p_items: items
    };
    var contents = items.map(function(item) {
      return { id: item.product_id, qty: item.quantity, price: item.expected_price };
    });
    trackShopCheckoutStart();
    var attribution = storefrontMeta.attribution();
    var data;
    if (attribution) {
      try {
        data = await storefrontRpc("submit_online_order_with_meta", Object.assign({ p_attribution: attribution }, args), timeout.signal);
      } catch (error) {
        if (error.code !== "PGRST202") throw error;
      }
    }
    if (!data) data = await storefrontRpc("submit_online_order", args, timeout.signal);

    if (!data.ok) {
      if (Array.isArray(data.changes) && data.changes.length) showShopCartChanges(data.changes);
      else setShopFormError(data.message || "Não foi possível registar a encomenda.");
      return;
    }

    var order = data.order;
    showShopOrder(order, phone);
    shopCart = [];
    shopCheckoutTracked = false;
    renderShopCart();
    shopLastAttempt = null;
    try { sessionStorage.removeItem("azul_checkout_request_" + org); } catch (e) {}

    var orderData = storefrontMeta.commerce(contents, order.total);
    storefrontMeta.track("OrderPlaced", orderData, String(order.id), true);
    document.getElementById("shopOrderWhatsApp").onclick = function() {
      storefrontMeta.track("WhatsAppClick", orderData, String(order.id), true);
    };
  } catch (error) {
    console.error("Erro ao registar encomenda:", error);
    setShopFormError("Não foi possível confirmar a resposta. Tente novamente para recuperar a mesma encomenda.");
  } finally {
    clearTimeout(timer);
    shopOrderPending = false;
    button.disabled = !shopStore || !shopCart.length;
    button.textContent = "Confirmar encomenda";
  }
}

function scrollToCart() {
  openShopCart();
  if (window.matchMedia && window.matchMedia("(max-width: 720px)").matches) return;
  var cart = document.getElementById("shopCart");
  if (cart) cart.scrollIntoView({ behavior: "smooth", block: "end" });
}

function toggleShopCart(forceOpen) {
  var cart = document.getElementById("shopCart");
  if (!cart) return;

  shopCartOpen = typeof forceOpen === "boolean" ? forceOpen : !shopCartOpen;
  cart.classList.toggle("is-open", shopCartOpen);
  var button = document.getElementById("shopCartToggle");
  if (button) button.setAttribute("aria-expanded", shopCartOpen ? "true" : "false");
}

function openShopCart() {
  toggleShopCart(true);
}

function refreshShopFilters() {
  clearTimeout(shopSearchDebounceTimer);
  if (shopFilterKey() === shopRenderedFilter && shopStore) return;
  if (shopUsesPagination || !shopStore) {
    loadShop();
    return;
  }
  shopRenderedFilter = shopFilterKey();
  shopVisibleProductsCount = 4;
  renderShopProducts();
}

function bindShopSearchInput() {
  var input = document.getElementById("shopSearch");
  if (!input) return;
  input.addEventListener("input", function() {
    clearTimeout(shopSearchDebounceTimer);
    shopSearchDebounceTimer = setTimeout(refreshShopFilters, 250);
  });
}

function bindShopCartToggle() {
  var button = document.getElementById("shopCartToggle");
  if (!button) return;

  button.addEventListener("click", function() {
    toggleShopCart();
  });
}

function shouldReloadShopForSettingsUpdate(payload) {
  if (!payload) return false;
  var org = shopParam("org");
  var slug = shopParam("loja");
  if (org && payload.organization_id && String(org) === String(payload.organization_id)) return true;
  if (slug && payload.slug && String(slug).toLowerCase() === String(payload.slug).toLowerCase()) return true;
  return false;
}

window.addEventListener("storage", function(event) {
  if (event.key !== "azul_online_store_updated") return;

  try {
    var payload = JSON.parse(event.newValue || "{}");
    if (shouldReloadShopForSettingsUpdate(payload)) {
      loadShop();
    }
  } catch (e) {}
});
document.addEventListener("DOMContentLoaded", function() {
  applyCachedShopBranding();
  var checkout = document.getElementById("shopCheckout");
  if (checkout) {
    checkout.addEventListener("focusin", trackShopCheckoutStart);
    checkout.addEventListener("submit", submitShopCheckout);
  }
  bindShopCartToggle();
  bindShopSearchInput();  
  initShopInfiniteScroll();
  
  var hero = document.getElementById("shopHero");
  var prev = document.getElementById("shopHeroPrev");
  var next = document.getElementById("shopHeroNext");

  if (prev) prev.addEventListener("click", function() {
    showShopHeroSlide(shopHeroIndex - 1, true);
  });
  if (next) next.addEventListener("click", function() {
    showShopHeroSlide(shopHeroIndex + 1, true);
  });
  if (hero) {
    hero.addEventListener("mouseenter", stopShopHeroAutoplay);
    hero.addEventListener("mouseleave", startShopHeroAutoplay);
    hero.addEventListener("touchstart", function(event) {
      shopHeroTouchStartX = event.touches && event.touches[0] ? event.touches[0].clientX : 0;
    }, { passive: true });
    hero.addEventListener("touchend", function(event) {
      var endX = event.changedTouches && event.changedTouches[0] ? event.changedTouches[0].clientX : 0;
      var distance = endX - shopHeroTouchStartX;
      if (Math.abs(distance) > 45) {
        showShopHeroSlide(shopHeroIndex + (distance < 0 ? 1 : -1), true);
      }
    }, { passive: true });
  }
  document.addEventListener("visibilitychange", function() {
    if (document.hidden) stopShopHeroAutoplay();
    else startShopHeroAutoplay();
  });
  loadShop(true);
});
