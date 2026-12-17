var shopStore = null;
var shopProducts = [];
var shopCart = [];
var shopCartOpenedFromUrl = false;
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
var shopDeliveryZones = [];
var shopCheckoutFields = ["shopCustomerName", "shopCustomerPhone", "shopCustomerArea", "shopCustomerAddress", "shopCustomerLandmark"];
var shopBrowseRestore = null;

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
      photo: row.photo || "",
      variation: row.variation || "",
      try_on_sizes: storefrontTryOnSizes(row.try_on_sizes, row.variation),
      price: Number(row.price) || 0,
      regular_price: Number(row.regular_price) || 0,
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
        photo: item.photo,
        variation: item.variation,
        try_on_sizes: item.try_on_sizes,
        price: Number(item.price) || 0,
        regular_price: item.regular_price,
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
  return storefrontPromotions.regularPrice(product,Number(product.sale_price) || 0);
}

function renderShopProductPrice(product, campaign) {
  var price = campaign?.price ?? (Number(product.sale_price) || 0);
  var regular = getShopRegularPrice(product);
  if (!(price > 0 && regular > price)) {
    return '<div class="shop-product-price">' + shopMoney(price) + '</div>';
  }
  return '<div class="shop-product-price-row">' +
    '<div class="shop-product-price-line"><div class="shop-product-price">' + shopMoney(price) + '</div>' +
    '<del class="shop-product-old-price">' + shopMoney(regular) + '</del></div>' +
    '<span class="shop-product-save">Poupa ' + shopMoney(regular - price) + '</span>' +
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
    return Math.min(114, Math.round(parseInt(color.slice(start, start + 2), 16) * 0.62));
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
      hero_title: store.hero_title || "",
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
    slide.inert = !active;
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
  var products = document.getElementById("catalogo");
  if (products) products.scrollIntoView({ behavior: "smooth", block: "start" });
}

function renderShopHero(store) {
  var track = document.getElementById("shopHeroTrack");
  var dots = document.getElementById("shopHeroDots");
  var prev = document.getElementById("shopHeroPrev");
  var next = document.getElementById("shopHeroNext");
  if (!track || !dots) return;

  var slides = normalizeShopHeroSlides(store && store.hero_slides);
  var fallbackTitle = shopEscape(store.hero_title || store.store_name || "Loja Azul");
  var fallbackMessage = shopEscape(store.welcome_message || "");
  var hero = document.getElementById("shopHero");
  if (hero) hero.classList.toggle("is-fallback", !slides.length);
  var imageSize = shopHasLimitedConnection() || window.matchMedia("(max-width: 720px)").matches ? "main" : "large";

  if (!slides.length) {
    track.innerHTML =
      '<article class="shop-hero-slide is-active shop-hero-fallback" aria-hidden="false">' +
        '<div class="shop-hero-content">' +
          '<h1 id="shopHeroTitle">' + fallbackTitle + '</h1>' +
          (fallbackMessage ? '<p>' + fallbackMessage + '</p>' : '') +
        '</div>' +
      '</article>';
  } else {
    track.innerHTML = slides.map(function(slide, index) {
      var title = shopEscape(slide.title || store.hero_title || "Escolha os produtos");
      var subtitle = shopEscape(slide.subtitle || store.welcome_message || "");
      var button = shopEscape(slide.button_label || "Ver produtos");
      return '<article class="shop-hero-slide' + (index === 0 ? ' is-active' : '') + '" aria-hidden="' + (index === 0 ? 'false' : 'true') + '"' + (index === 0 ? '' : ' inert') + '>' +
        '<img ' + (index === 0 ? 'src="' : 'data-src="') + shopEscape(storefrontImageSize(slide.image_url, imageSize)) + '" alt="" decoding="async"' +
          (index === 0 ? (shopHasLimitedConnection() ? ' fetchpriority="low"' : ' fetchpriority="high"') : '') + '>' +
        '<div class="shop-hero-content">' +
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
  var themeColor = normalizeShopColor(store.theme_color);
  var fontFamily = getShopFontFamily(store.font_family);
  var logoUrl = String(store.logo_url || "").trim() || "Assets/icon-192.png";

  document.title = name;
  document.documentElement.style.setProperty("--blue", themeColor);
  document.documentElement.style.setProperty("--blue2", darkenShopColor(themeColor));
  document.documentElement.style.setProperty("--shop-font-family", fontFamily);
  document.querySelector('meta[name="theme-color"]').content = themeColor;
  document.getElementById("shopName").textContent = name;
  document.querySelector(".shop-brand img").src = logoUrl;
  renderShopHero(store);
  setShopDeliveryZones(storefrontDeliveryZones(store.storefront_preferences));
  storefrontAnnouncement.render(document.getElementById("storefrontAnnouncement"),
    store.storefront_preferences?.delivery_announcement, shopDeliveryZones.length ? showShopDeliveryRates : null);
  var services = document.getElementById("shopServiceBar");
  var support = document.getElementById("shopSupportLink");
  var phone = normalizeShopPhone(store.whatsapp_phone).replace(/^00/, "");
  if (services && support) {
    support.hidden = !/^[1-9][0-9]{7,14}$/.test(phone);
    services.hidden = !store.organization_id && support.hidden;
    if (!support.hidden) support.href = "https://wa.me/" + phone;
    else support.removeAttribute("href");
  }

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
  var area = getShopInputValue("shopCustomerArea");
  var landmark = getShopInputValue("shopCustomerLandmark");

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
    address: [area ? "Bairro: " + area : "", address, landmark ? "Referência: " + landmark : ""].filter(Boolean).join("\n")
  };
}

function setShopDeliveryZones(zones) {
  shopDeliveryZones = zones;
  document.getElementById("shopDeliveryZones").innerHTML = zones.map(function(zone) {
    return '<option value="' + shopEscape(zone.name) + '">' + (zone.fee == null ? "A confirmar" : shopMoney(zone.fee)) + '</option>';
  }).join("");
  updateShopDeliveryTotals();
}

function getShopDeliveryQuote() {
  var area = getShopInputValue("shopCustomerArea");
  var zone = storefrontDeliveryZone(shopDeliveryZones, area);
  return { area: zone ? zone.name : area, fee: zone ? zone.fee : null, eta: zone ? zone.eta : "" };
}

function showShopDeliveryRates(button) {
  var field = document.getElementById("shopCustomerArea");
  var inCart = !!button.closest("#shopCart");
  function select(area) {
    field.value = area;
    saveShopCheckoutDraft();
    if (inCart) field.focus();
  }
  storefrontDeliveryRates.open({
    zones:shopDeliveryZones,
    phone:shopStore?.whatsapp_phone,
    selected:field.value,
    choose:function(zone,area) { select(area); },
    chooseUnknown:inCart ? function(area) { select(area || field.value); } : null
  });
}

function updateShopDeliveryTotals() {
  var subtotal = getShopCartTotal();
  var quote = getShopDeliveryQuote();
  var promotion = currentShopPromoQuote();
  var discount = Number(promotion?.discount) || 0;
  var regular = shopCart.reduce(function(sum,item) { return sum + shopCartRegularPrice(item) * item.qty; },0);
  var savings = regular - subtotal;
  var fee = quote.fee == null ? null : Math.max(quote.fee - (Number(promotion?.delivery_discount) || 0), 0);
  var original = document.getElementById("shopItemsOriginal");
  var itemsTotal = document.getElementById("shopItemsTotal");
  document.getElementById("shopItemsTotalLabel").textContent = savings || discount ? "Artigos antes dos descontos" : "Subtotal dos artigos";
  itemsTotal.textContent = shopMoney(regular);
  itemsTotal.hidden = !!(savings || discount);
  original.textContent = itemsTotal.textContent;
  original.hidden = !itemsTotal.hidden;
  document.getElementById("shopItemsLine").hidden = fee == null && !discount && !savings;
  document.getElementById("shopItemDiscount").hidden = !savings;
  document.getElementById("shopItemDiscountAmount").textContent = "−" + shopMoney(savings);
  var saved = savings + discount + (Number(promotion?.delivery_discount) || 0);
  document.getElementById("shopTotalSavings").hidden = !saved;
  document.getElementById("shopTotalSavingsAmount").textContent = shopMoney(saved);
  document.getElementById("shopDeliveryFee").textContent = fee == null ? "A confirmar" : (fee === 0 ? "Grátis" : shopMoney(fee));
  var eta = document.getElementById("shopDeliveryEta");
  if (eta) eta.textContent = quote.eta || "A confirmar";
  document.getElementById("shopPayableLabel").textContent = fee == null ? "Subtotal dos produtos" : "Total a pagar na entrega";
  document.getElementById("shopPayableTotal").textContent = shopMoney(subtotal - discount + (fee || 0));
  var area = getShopInputValue("shopCustomerArea");
  var found = storefrontDeliveryZone(shopDeliveryZones,area);
  var selection = document.getElementById("shopDeliverySelection");
  if (selection) {
    selection.hidden = !found;
    selection.textContent = found ? area + " · " + storefrontDeliveryRates.feeLabel(found.fee) + (found.eta ? " · " + found.eta : "") : "";
  }
  var unlisted = document.getElementById("shopDeliveryUnlisted");
  if (unlisted) {
    unlisted.hidden = !area || !!found;
    unlisted.textContent = area && !found ? "Bairro fora da lista. A loja confirma por WhatsApp a disponibilidade, a tarifa e o prazo." : "";
  }
  renderShopPromoFeedback(promotion, quote, subtotal);
}

function restoreShopCheckoutDraft() {
  try {
    var key = getShopCartStorageKey();
    var draft = JSON.parse(sessionStorage.getItem(key + ":draft") || "null");
    shopCheckoutFields.forEach(function(id) {
      var field = document.getElementById(id);
      var saved = draft && draft[id];
      if (typeof saved === "string" && !field.value) field.value = saved.slice(0, field.maxLength);
    });
    var area = document.getElementById("shopCustomerArea");
    var chosen = sessionStorage.getItem(key + ":delivery");
    if (chosen !== null) area.value = chosen.slice(0, area.maxLength);
  } catch (error) {}
}

function saveShopCheckoutDraft() {
  var draft = Object.fromEntries(shopCheckoutFields.map(function(id) { return [id, document.getElementById(id).value]; }));
  try {
    var key = getShopCartStorageKey();
    sessionStorage.setItem(key + ":draft", JSON.stringify(draft));
    sessionStorage.setItem(key + ":delivery", draft.shopCustomerArea);
  } catch (error) {}
  updateShopDeliveryTotals();
  queueShopPromoQuote();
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
  var scarcity = storefrontPromotions.stock(shopPromotions, product);
  if (scarcity) return { className: "is-low", label: "Stock baixo", text: scarcity };
  if (shopStore && shopStore.show_stock && stock > 0 && stock <= 3) {
    return { className: "is-low", label: "Poucas unidades", text: stock + " disponivel" };
  }
  if (shopStore && shopStore.show_stock) {
    return { className: "is-available", label: "Disponivel", text: stock + " disponiveis" };
  }
  return { className: "is-available", label: "Disponivel", text: "Disponível para encomenda" };
}

function getShopProductMainMedia(product) {
  return storefrontCatalogueMainMedia(product);
}

function getShopProductCartPhoto(product) {
  var media = getShopProductMainMedia(product);
  return storefrontCartThumbnail(media && media.type === "image" ? media.url : product.photo);
}

function renderShopProductMedia(product, name, index) {
  var media = getShopProductMainMedia(product);
  var url = media && media.url ? String(media.url).trim() : String(product.photo || "").trim();
  var limited = shopHasLimitedConnection();
  var eager = index < (limited ? 1 : 2);
  var size = window.azulStorefrontImageSize || (limited || window.matchMedia("(max-width: 460px)").matches ? "card_small" : "card");
  if (media && media.type === "video" && url) {
    return '<div class="shop-product-image"><video src="' + shopEscape(url) + '" muted playsinline loop preload="none"></video></div>';
  }
  if (url) {
    return '<div class="shop-product-image"><img ' + (eager ? 'src="' : 'data-storefront-src="') +
      shopEscape(storefrontImageSize(url, size)) + '" alt="' + name + '" ' +
      (eager ? 'loading="eager"' + (index === 0 ? ' fetchpriority="high"' : '') : 'loading="lazy" fetchpriority="low"') + ' decoding="async"></div>';
  }
  return '<div class="shop-product-image">' + shopEscape(String(product.name || "A").charAt(0).toUpperCase()) + '</div>';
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

function findShopProduct(id) {
  return shopKnownProducts.get(String(id));
}

function getShopCartStockNeeded(id) {
  return shopCart.reduce(function(quantity, row) {
    if (String(row.id) !== String(id)) return quantity;
    return quantity + row.qty + (row.try_on_sizes?.length || 0);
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
    container.innerHTML = '<p class="storefront-visually-hidden" role="status">A carregar produtos…</p>' +
      '<div class="shop-skeleton" aria-hidden="true"></div>'.repeat(shopHasLimitedConnection() ? 2 : 4);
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
  ensureShopPromotions();
  if (!shopCartOpenedFromUrl && shopParam("cart") === "open") {
    shopCartOpenedFromUrl = true;
    openShopCart(shopParam("checkout") === "1");
  }
}

function shopProductUrl(id) {
  var url = new URL("produto.html", window.location.href);
  var org = shopParam("org");
  var slug = shopParam("loja");
  if (org) url.searchParams.set("org", org);
  if (slug) url.searchParams.set("loja", slug);
  url.searchParams.set("produto", id);
  return storefrontPromotions.passParams(url).toString();
}

function saveShopBrowseState() {
  if (!shopStore || shopRenderedFilter !== shopFilterKey()) return;
  try {
    var key = getShopCartStorageKey() + ":browse";
    var state = { at: Date.now(), query: document.getElementById("shopSearch").value,
      category: shopActiveCategory, y: window.scrollY, visible: shopVisibleProductsCount,
      payload: { ok: true, store: shopStore, products: shopProducts, next_cursor: shopNextPage } };
    if (shopUsesPagination) state.payload.categories = shopCategories;
    if (JSON.stringify(state.payload).length > 280000) delete state.payload;
    sessionStorage.setItem(key, JSON.stringify(state));
  } catch (error) {}
}

function restoreShopBrowseState() {
  var view = performance.getEntriesByType("navigation")[0];
  if (shopParam("voltar") !== "1" && (!view || view.type !== "back_forward")) return false;
  try {
    var state = JSON.parse(sessionStorage.getItem(getShopCartStorageKey() + ":browse") || "null");
    if (!state) return false;
    document.getElementById("shopSearch").value = state.query || "";
    shopActiveCategory = state.category || "";
    var updated = JSON.parse(localStorage.getItem("azul_online_store_updated") || "null");
    if (!state.payload || Date.now() - state.at > 120000 ||
      (updated && updated.at > state.at && shouldReloadShopForSettingsUpdate(updated))) {
      shopBrowseRestore = { y: Number(state.y) || 0, filter: shopFilterKey() };
      return false;
    }
    applyShopPayload(state.payload, shopFilterKey());
    if (!shopUsesPagination && state.visible > shopVisibleProductsCount) {
      shopVisibleProductsCount = state.visible;
      renderShopProducts();
    }
    window.scrollTo(0, state.y);
    return true;
  } catch (error) {
    return false;
  }
}

async function resumeShopBrowsePosition() {
  var restore = shopBrowseRestore;
  shopBrowseRestore = null;
  if (!restore || !shopStore || restore.filter !== shopFilterKey()) return;
  for (var page = 0; page < 24 && document.documentElement.scrollHeight < restore.y + window.innerHeight; page++) {
    var before = shopNextPage || shopVisibleProductsCount;
    await loadMoreShopProducts();
    if (restore.filter !== shopFilterKey()) return;
    if (before === (shopNextPage || shopVisibleProductsCount)) break;
  }
  window.scrollTo(0, restore.y);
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
  var visibleCount = shopUsesPagination ? list.length : Math.min(list.length, shopVisibleProductsCount);
  var resultCount = document.getElementById("shopResultCount");
  if (resultCount) resultCount.textContent = visibleCount
    ? visibleCount + (visibleCount === 1 ? " produto visível" : " produtos visíveis")
    : "";
  if (!list.length) {
    container.innerHTML = '<div class="shop-empty">Nenhum produto encontrado.</div>';
    return;
  }

  startIndex = append ? startIndex : 0;
  var sliceToRender = list.slice(startIndex, visibleCount);
  var html = sliceToRender.map(function(product, i) { return renderShopProductCard(product, startIndex + i); }).join("");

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

function renderShopProductCard(product, globalIndex) {
    var id = shopEscape(product.id);
    var name = shopEscape(product.name || "");
    var detailUrl = shopEscape(shopProductUrl(product.id));
    var category = shopEscape(product.category || "Produto");
    var status = getShopStockStatus(product);
    var isOut = status.className === "is-out";
    var image = renderShopProductMedia(product, name, globalIndex);
    var selected = shopOfferId();
    var offer = storefrontPromotions.productOffer(shopPromotions, product, selected);
    var campaign = storefrontPromotions.unitOffer(shopPromotions, product);
    var terms = campaign ? campaign.offer.name + ' · Em 1 artigo' : storefrontPromotions.offerTerms(
      offer || storefrontPromotions.productOffer(shopPromotions, product, selected, true));
    var price = campaign?.price ?? Number(product.sale_price);
    var reduced = price > 0 && price < getShopRegularPrice(product);

    return '<article class="shop-product-card' + (isOut ? ' is-out' : '') + '">' +
      '<div class="shop-product-media-wrap">' +
        image +
        (reduced ? '<span class="shop-promo-badge">' + storefrontDiscountLabel(price, getShopRegularPrice(product)) + '</span>' : '') +
        '<span class="shop-stock-badge ' + status.className + '">' + shopEscape(status.label) + '</span>' +
        storefrontPromotions.cardBadges(offer, offer?.id === selected) +
      '</div>' +
      '<div class="shop-product-info">' +
        '<strong title="' + name + '">' + name + '</strong>' +
        '<small title="' + category + '">' + category + '</small>' +
        '<span class="shop-product-stock-text">' + shopEscape(status.text) + '</span>' +
        renderShopProductPrice(product,campaign) +
        (terms ? '<small class="storefront-offer-card-note">' + shopEscape(terms) + '</small>' : '') +
      '</div>' +
      '<div class="shop-product-actions">' +
        '<a class="shop-view-btn" data-product-id="' + id + '" href="' + detailUrl + '" aria-label="Ver detalhes de ' + name + '"><span class="shop-view-label storefront-icon-label">Ver produto' + storefrontIcons.svg("arrow-right") + '</span></a>' +
        '<button type="button" class="shop-add-card-btn" data-cart-add onclick="addShopProduct(\'' + id + '\')"' + (isOut ? ' disabled' : '') + '>' +
          (isOut ? 'Esgotado' : '<span class="storefront-icon-label">' + storefrontIcons.svg("plus") + 'Adicionar</span>') + '</button>' +
      '</div>' +
    '</article>';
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
  if (shopOrderPending || storefrontCartNotice.recentlyAdded(id)) return;
  var product = findShopProduct(id);
  if (!product) return;
  var sizes = storefrontVariations(product);
  var needsSize = sizes.length > 1;
  window.storefrontAnalytics?.track("add_click", id, needsSize);
  if (needsSize) {
    saveShopBrowseState();
    var url = new URL(shopProductUrl(id));
    url.searchParams.set("adicionar", "1");
    url.hash = "tamanhos";
    window.location.href = url.toString();
    return;
  }

  var size = sizes[0] || "";
  var qty = getTempQty(id);
  var stock = Number(product.stock_shop) || 0;

  if (getShopCartStockNeeded(id) + qty > stock) {
    var message = stock > 0 ? "Stock disponível: " + stock + " unidade(s)." : "Produto esgotado.";
    document.getElementById("shopCartFeedback").textContent = message;
    if (shopCart.length) {
      openShopCart();
      setShopFormError(message);
    }
    return;
  }

  var existing = shopCart.find(function(item) {
    return String(item.id) === String(id) && item.variation === size && !item.try_on_sizes?.length;
  });

  var added = {
    id: product.id,
    name: product.name || "Produto",
    code: product.code || "",
    photo: getShopProductCartPhoto(product),
    variation: size,
    price: Number(product.sale_price) || 0,
    regular_price: getShopRegularPrice(product),
    qty: qty
  };
  if (existing) {
    existing.qty += qty;
    existing.price = added.price;
    existing.regular_price = added.regular_price;
  } else {
    shopCart.push(added);
  }

  var qtyEl = document.getElementById("shop-qty-" + id);
  if (qtyEl) qtyEl.textContent = "1";
  renderShopCart();
  flashShopCartSummary();
  document.getElementById("shopCartFeedback").textContent = product.name + " adicionado ao carrinho.";
  var campaign = storefrontPromotions.lineOffer(shopPromotions,product,qty);
  storefrontCartNotice.show(id, added, shopMoney(campaign?.price ?? added.price * qty) +
    (campaign ? " · " + campaign.offer.name + " no carrinho" : ""),
    openShopCart, function() { openShopCart(true); });
  window.storefrontAnalytics?.track("cart_add", product.id);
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

function removeShopCartTryOn(index) {
  if (shopOrderPending) return;
  var item = shopCart[index];
  if (!item?.try_on_sizes?.length) return;
  var standard = shopCart.find(function(row) {
    return row !== item && row.id === item.id && row.variation === item.variation &&
      row.price === item.price && !row.try_on_sizes?.length;
  });
  if (standard) {
    standard.qty += item.qty;
    shopCart.splice(index, 1);
  } else {
    item.try_on_sizes = [];
  }
  setShopFormError("");
  renderShopCart();
}

function changeShopCartItemQty(index, delta) {
  if (shopOrderPending) return;
  var item = shopCart[index];
  if (!item) return;
  if (delta > 0 && item.try_on_sizes?.length) return;
  var nextQty = item.qty + delta;
  if (nextQty <= 0) {
    removeShopCartItem(index);
    return;
  }

  var product = findShopProduct(item.id);
  if (delta > 0 && product && getShopCartStockNeeded(item.id) + delta > Number(product.stock_shop || 0)) {
    setShopFormError(shopStore.show_stock
      ? "Stock disponível: " + Math.max(Number(product.stock_shop) || 0, 0) + " unidade(s)."
      : "Não há stock para aumentar a quantidade.");
    return;
  }

  item.qty = nextQty;
  renderShopCart();
}

function flashShopCartSummary() {
  var cart = document.getElementById("shopHeaderCart");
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

function shopCartRegularPrice(item) {
  var product = findShopProduct(item.id);
  return product && Number(product.sale_price) === item.price
    ? getShopRegularPrice(product) : storefrontPromotions.regularPrice(item,item.price);
}

function renderShopCart() {
  var list = document.getElementById("shopCartList");
  var count = document.getElementById("shopCartCount");
  var btn = document.getElementById("shopWhatsappBtn");

  var qty = shopCart.reduce(function(sum, item) {
    return sum + (Number(item.qty) || 0);
  }, 0);

  saveShopCartToStorage();

  if (count) count.textContent = String(qty);
  document.getElementById("shopCartCountLabel").textContent = qty === 1 ? "produto" : "produtos";
  storefrontRenderCartCount("shopHeaderCartCount", qty);
  document.getElementById("shopCart").classList.toggle("has-items", !!qty);
  document.getElementById("shopCartFooter").hidden = !qty;
  updateShopDeliveryTotals();
  queueShopPromoQuote();
  if (qty) document.getElementById("shopOrderConfirmation").hidden = true;
  if (btn) btn.disabled = shopOrderPending || !shopStore || !shopCart.length;

  if (!list) return;

  if (!shopCart.length) {
    list.innerHTML = '<div class="shop-empty"><span class="storefront-icon-label">' + storefrontIcons.svg("shopping-bag") + 'Nenhum produto no carrinho.</span></div>';
    return;
  }

  list.innerHTML = shopCart.map(function(item, index) {
    var source = findShopProduct(item.id);
    var photo = item.photo || (source && getShopProductCartPhoto(source));
    var tryOn = item.try_on_sizes?.length > 0;
    return '<div class="shop-cart-item">' +
      '<span class="storefront-cart-thumbnail">' + (photo ? '<img src="' + shopEscape(photo) + '" alt="" loading="lazy" decoding="async">' :
        shopEscape(String(item.name || "").charAt(0).toUpperCase())) + '</span>' +
      '<div class="shop-cart-item-main">' +
        '<strong title="' + shopEscape(item.name) + '">' + shopEscape(item.name) + '</strong>' +
        '<small>' + (item.variation && !tryOn ? 'Tamanho/opção: ' + shopEscape(item.variation) + ' · ' : '') +
          (shopCartRegularPrice(item) > item.price ? '<del>' + shopMoney(shopCartRegularPrice(item)) + '</del> ' : '') +
          shopMoney(item.price) + '</small>' +
        (tryOn ? '<small>Prova na entrega: ' + shopEscape([item.variation].concat(item.try_on_sizes).join(' / ')) +
          ' · Paga apenas a peça escolhida.</small><button type="button" class="shop-cart-remove" onclick="removeShopCartTryOn(' +
          index + ')">Manter só ' + shopEscape(item.variation) + '</button>' : '') +
      '</div>' +
      '<span class="shop-cart-item-total">' + shopMoney(item.qty * item.price) + '</span>' +
      '<div class="shop-cart-item-actions" aria-label="Quantidade de ' + shopEscape(item.name) + '">' +
        '<button type="button" onclick="changeShopCartItemQty(' + index + ', -1)" aria-label="Diminuir">' + storefrontIcons.svg("minus") + '</button>' +
        '<strong>' + item.qty + '</strong>' +
        '<button type="button" onclick="changeShopCartItemQty(' + index + ', 1)" aria-label="Aumentar"' + (tryOn ? ' disabled' : '') + '>' + storefrontIcons.svg("plus") + '</button>' +
        '<button type="button" class="shop-cart-remove storefront-icon-label" onclick="removeShopCartItem(' + index + ')">' + storefrontIcons.svg("trash-2") + 'Remover</button>' +
      '</div>' +
    '</div>';
  }).join("");
}

function makeShopCheckoutItems() {
  return shopCart.map(function(item) {
    var line = {
      product_id: String(item.id),
      variation: String(item.variation || "").trim(),
      quantity: item.qty,
      expected_price: item.price
    };
    if (item.try_on_sizes?.length) line.try_on_sizes = item.try_on_sizes;
    return line;
  });
}

async function getShopRequest(org, customer, items, delivery, offer) {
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
    attempt = { fingerprint: fingerprint, id: crypto.randomUUID(), delivery: delivery, offer: offer };
  }
  if (!attempt.trackingKey) {
    attempt.trackingKey = Array.from(crypto.getRandomValues(new Uint8Array(32)), function(byte) {
      return byte.toString(16).padStart(2, "0");
    }).join("");
    try {
      sessionStorage.setItem(key, JSON.stringify(attempt));
    } catch (e) {}
  }

  shopLastAttempt = attempt;
  return attempt;
}

function showShopCartChanges(changes) {
  var updatedPrice = false;
  var messages = changes.map(function(change) {
    var matching = shopCart.filter(function(item) {
      return String(item.id) === String(change.product_id) &&
        String(item.variation || "").trim() === change.variation;
    });
    var row = matching[0];
    var name = row ? row.name + (row.variation ? " (" + row.variation + ")" : "") : "Produto";
    if (change.reason === "price" && row) {
      var oldPrice = row.price;
      var newPrice = Number(change.unit_price);
      if (matching.every(function(item) { return item.price === newPrice; })) return "";
      matching.forEach(function(item) { item.price = newPrice; item.regular_price = Number(change.regular_price) || 0; });
      updatedPrice = true;
      return name + ": preço atualizado de " + shopMoney(oldPrice) + " para " + shopMoney(newPrice) + ".";
    }
    if (change.reason === "stock") {
      return name + (shopStore.show_stock ? ": stock disponível de " + change.stock + " unidade(s)." : ": quantidade indisponível.")
        + " Ajuste ou retire o produto.";
    }
    if (change.reason === "variation") {
      return name + ": opção indisponível. Retire esta opção e escolha outra na ficha do produto.";
    }
    if (change.reason === "try_on_sizes") {
      return name + ": os tamanhos para prova mudaram. Mantenha só o tamanho preferido ou escolha novamente na ficha.";
    }
    if (change.reason === "try_on_stock") {
      return name + ": stock insuficiente para levar todos os tamanhos. Reduza as quantidades ou retire a prova.";
    }
    return name + ": indisponível. Retire o produto do carrinho.";
  }).filter(Boolean);

  if (updatedPrice) {
    renderShopCart();
    messages.push("Confira o novo total antes de confirmar.");
  }
  setShopFormError(messages.join(" "));
}

function showShopOrder(order, phone, trackingKey) {
  var confirmation = document.getElementById("shopOrderConfirmation");
  var receipt = document.getElementById("shopOrderReceipt");
  var link = document.getElementById("shopOrderWhatsApp");
  receipt.textContent = "Encomenda " + order.order_number + " registada. " +
    (Number(order.savings) > 0 ? "Poupou " + shopMoney(order.savings) + ". " : "") +
    (order.payable_total != null ? "Total a pagar na entrega: " + shopMoney(order.payable_total) + "." :
      "Produtos: " + shopMoney(order.total) + ". Entrega a confirmar.") +
    (order.delivery_eta ? " Prazo estimado: " + order.delivery_eta + "." : "") + " Envie a encomenda à loja pelo WhatsApp.";
  var trackingUrl = order.tracking_available === true && /^[0-9a-f]{64}$/.test(trackingKey || "")
    ? new URL("/acompanhar.html#" + trackingKey, location.origin).href : "";
  var trackingLink = document.getElementById("shopOrderTracking");
  if (trackingLink) {
    trackingLink.hidden = !trackingUrl;
    if (trackingUrl) trackingLink.href = trackingUrl;
    else trackingLink.removeAttribute("href");
  }
  link.href = "https://wa.me/" + phone + "?text=" + encodeURIComponent(order.whatsapp_message +
    (trackingUrl ? "\n\nAcompanhar encomenda: " + trackingUrl : ""));
  confirmation.hidden = false;
  receipt.focus();
  return link;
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

  var button = document.getElementById("shopWhatsappBtn");
  var buttonLabel = button.querySelector("[data-button-label]") || button;
  var timeout = new AbortController();
  var timer;
  shopOrderPending = true;
  button.disabled = true;
  buttonLabel.textContent = "A registar encomenda…";

  try {
    await queueShopPromoQuote(true);
    var items = makeShopCheckoutItems();
    var delivery = getShopDeliveryQuote();
    var offer = shopCheckoutOffer();
    var attempt = await getShopRequest(org, customer, items, delivery, offer);
    timer = setTimeout(function() { timeout.abort(); }, 15000);
    var args = {
      p_org_id: org,
      p_request_id: attempt.id,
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
    var hasTryOn = items.some(function(item) { return !!item.try_on_sizes; });
    if (shopStore.storefront_preferences || hasTryOn || shopPromoNeeded() ||
      shopCart.some(function(item) { return shopCartRegularPrice(item) > item.price; })) {
      var checkout = Object.assign({
        p_delivery: attempt.delivery || delivery, p_attribution: attribution || null
      }, args);
      var source = window.storefrontAnalytics?.checkoutSource();
      try {
        data = await storefrontRpc("submit_storefront_campaign_order", Object.assign({
          p_source: source || null, p_tracking_key: attempt.trackingKey, p_offer: attempt.offer || offer
        }, checkout), timeout.signal);
      } catch (error) {
        if (error.code !== "PGRST202" || offer.awards.length || offer.code || hasTryOn) throw error;
        try {
          data = await storefrontRpc("submit_storefront_order_tracked", Object.assign({
            p_source: source || null, p_tracking_key: attempt.trackingKey
          }, checkout), timeout.signal);
        } catch (legacyError) {
          if (legacyError.code !== "PGRST202") throw legacyError;
        }
      }
      if (!data && source) {
        try {
          data = await storefrontRpc("submit_storefront_order_with_source", Object.assign({ p_source: source }, checkout), timeout.signal);
        } catch (error) {
          if (error.code !== "PGRST202") throw error;
        }
      }
      if (!data) data = await storefrontRpc("submit_storefront_order", checkout, timeout.signal);
    } else if (attribution) {
      try {
        data = await storefrontRpc("submit_online_order_with_meta", Object.assign({ p_attribution: attribution }, args), timeout.signal);
      } catch (error) {
        if (error.code !== "PGRST202") throw error;
      }
    }
    if (!data) data = await storefrontRpc("submit_online_order", args, timeout.signal);

    if (!data.ok) {
      if (data.error === "campaign_quote") {
        applyShopPromoQuote(data.quote);
        attempt.offer = shopCheckoutOffer();
        try { sessionStorage.setItem("azul_checkout_request_" + org, JSON.stringify(attempt)); } catch (e) {}
        setShopFormError(data.message);
      } else if (data.error === "delivery_quote") {
        shopLastAttempt = null;
        try { sessionStorage.removeItem("azul_checkout_request_" + org); } catch (e) {}
        setShopDeliveryZones(storefrontDeliveryZones({ delivery_zones: data.delivery_zones }));
        queueShopPromoQuote(false, true);
        setShopFormError(data.message);
      } else if (Array.isArray(data.changes) && data.changes.length) showShopCartChanges(data.changes);
      else setShopFormError(data.message || "Não foi possível registar a encomenda.");
      return;
    }

    var order = data.order;
    var whatsappLink = showShopOrder(order, phone, attempt.trackingKey);
    shopCart = [];
    shopCheckoutTracked = false;
    renderShopCart();
    shopLastAttempt = null;
    try {
      sessionStorage.removeItem("azul_checkout_request_" + org);
      sessionStorage.removeItem(getShopCartStorageKey() + ":draft");
    } catch (e) {}

    var orderData = storefrontMeta.commerce(contents, order.total);
    storefrontMeta.track("OrderPlaced", orderData, String(order.id), true);
    whatsappLink.onclick = function() {
      window.storefrontAnalytics?.track("whatsapp_order", null, true);
      storefrontMeta.track("WhatsAppClick", orderData, String(order.id), true);
    };
    whatsappLink.click();
  } catch (error) {
    console.error("Erro ao registar encomenda:", error);
    setShopFormError("Não foi possível confirmar a resposta. Tente novamente para recuperar a mesma encomenda.");
  } finally {
    clearTimeout(timer);
    shopOrderPending = false;
    button.disabled = !shopStore || !shopCart.length;
    buttonLabel.textContent = "Confirmar encomenda";
  }
}

function openShopCart(checkout) {
  storefrontCartNotice.hide();
  var cart = document.getElementById("shopCart");
  if (!cart.open) {
    storefrontMeta.mountPreferences(document.getElementById("shopCartPrivacy"));
    cart.showModal();
  }
  if (checkout && shopCart.length) document.getElementById("shopCustomerArea").focus();
  queueShopPromoQuote(false, true);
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
  var form = document.getElementById("shopSearchForm");
  if (form) form.addEventListener("submit", function(event) {
    event.preventDefault();
    refreshShopFilters();
    input.blur();
    scrollToShopProducts();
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
      if (payload.campaigns_changed) {
        ensureShopPromotions(true);
        return;
      }
      loadShop();
    }
  } catch (e) {}
});
document.addEventListener("DOMContentLoaded", function() {
  applyCachedShopBranding();
  var checkout = document.getElementById("shopCheckout");
  if (checkout) {
    restoreShopCheckoutDraft();
    checkout.addEventListener("focusin", trackShopCheckoutStart);
    checkout.addEventListener("input", saveShopCheckoutDraft);
    checkout.addEventListener("submit", submitShopCheckout);
    document.getElementById("shopWhatsappBtn").addEventListener("click", function() {
      window.storefrontAnalytics?.track("checkout_click");
    });
  }
  var cart = document.getElementById("shopCart");
  cart.addEventListener("close", function() { storefrontMeta.mountPreferences(); });
  cart.addEventListener("click", function(event) {
    if (event.target === cart) cart.close();
  });
  bindShopSearchInput();
  document.querySelector(".shop-shell").addEventListener("click", function(event) {
    var link = event.target.closest("a.shop-view-btn");
    if (!link) return;
    window.storefrontAnalytics?.track("catalog_click", link.dataset.productId, true);
    saveShopBrowseState();
  });
  window.addEventListener("pageshow", function(event) {
    if (event.persisted) {
      loadShopCartFromStorage();
      restoreShopCheckoutDraft();
      renderShopCart();
    }
  });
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
  if (!restoreShopBrowseState()) loadShop(true).then(resumeShopBrowsePosition);
});
