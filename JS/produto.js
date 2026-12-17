var productStore = null;
var productPromotions = [];
var productPromotionsOffset = 0;
var productPromotionsTimer;
var productItem = null;
var productStoreProducts = [];
var productQuantity = 1;
var productSelectedVariation = "";
var productSelectedTryOnSizes = [];
var productAddAfterSize = false;
var productSizeRefresh = 0;
var productSelectedMediaIndex = 0;
var productPageCart = [];
var productCartFeedbackTimer = null;
var productCartPromoRequest = 0;

function productParam(name) {
  return new URLSearchParams(window.location.search).get(name) || "";
}

function productEscape(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function productMoney(value) {
  return (Number(value) || 0).toLocaleString("pt-AO", { maximumFractionDigits: 6 }) + " Kz";
}

function getProductRegularPrice(product) {
  return storefrontPromotions.regularPrice(product,Number(product.sale_price) || 0);
}

function isProductPromo(product) {
  var price = Number(product && product.sale_price) || 0;
  var regular = getProductRegularPrice(product);
  return !!(product && product.promo_active && price > 0 && regular > price);
}

function renderProductPriceBlock(product) {
  var campaign = storefrontPromotions.unitOffer(productPromotions, product);
  var price = campaign?.price ?? (Number(product.sale_price) || 0);
  var regular = getProductRegularPrice(product);
  var terms = campaign ? "" : storefrontPromotions.offerTerms(storefrontPromotions.productOffer(
    productPromotions,product,storefrontPromotions.id(productParam("oferta")),true));
  var termsLine = terms ? '<div class="product-promo-save">' + productEscape(terms) + '</div>' : "";
  if ((!campaign && !isProductPromo(product)) || price >= regular) {
    return '<div class="product-price">' + productMoney(price) + '</div>' + termsLine;
  }
  var label = campaign ? campaign.offer.name : String(product.promo_label || "").trim();
  var savings = "Poupa " + productMoney(regular - price) + (campaign ? " em 1 artigo" : "");
  return '<div class="product-price-box"><div class="product-price-line">' +
    '<strong class="product-price">' + productMoney(price) + '</strong>' +
    '<del class="product-old-price">' + productMoney(regular) + '</del>' +
    '<span class="product-discount">' + storefrontDiscountLabel(price, regular) + '</span></div>' +
    '<span class="product-promo-save">' + (label ? productEscape(label) + ' · ' : '') +
    '<strong>' + productEscape(savings) + '</strong></span>' + termsLine + '</div>';
}

function renderProductCardPrice(product, campaign) {
  var price = campaign?.price ?? (Number(product.sale_price) || 0);
  var regular = getProductRegularPrice(product);
  if (!(price > 0 && regular > price)) {
    return '<div class="shop-product-price">' + productMoney(price) + '</div>';
  }
  return '<div class="shop-product-price-row">' +
    '<div class="shop-product-price-line"><div class="shop-product-price">' + productMoney(price) + '</div>' +
    '<del class="shop-product-old-price">' + productMoney(regular) + '</del></div>' +
    '<span class="shop-product-save">Poupa ' + productMoney(regular - price) + '</span>' +
  '</div>';
}

function getProductStockStatus(product) {
  var stock = Number(product && product.stock_shop) || 0;
  if (stock <= 0) {
    return { className: "is-out", label: "Esgotado", text: "Produto sem stock" };
  }
  if (productStore && productStore.show_stock && stock > 0 && stock <= 3) {
    return { className: "is-low", label: "Poucas unidades", text: stock + " disponivel" };
  }
  if (productStore && productStore.show_stock) {
    return { className: "is-available", label: "Disponivel", text: stock + " disponiveis" };
  }
  return { className: "is-available", label: "Disponivel", text: "Disponível para encomenda" };
}

function normalizeProductColor(value) {
  var color = String(value || "").trim();
  return /^#[0-9a-f]{6}$/i.test(color) ? color : "#0b3d91";
}

function darkenProductColor(hex) {
  var color = normalizeProductColor(hex).slice(1);
  return "#" + [0, 2, 4].map(function(start) {
    var part = Math.min(114, Math.round(parseInt(color.slice(start, start + 2), 16) * .62));
    return part.toString(16).padStart(2, "0");
  }).join("");
}

function productCatalogUrl() {
  var url = new URL("loja.html", window.location.href);
  var org = productParam("org");
  var slug = productParam("loja");
  if (org) url.searchParams.set("org", org);
  if (slug) url.searchParams.set("loja", slug);
  return storefrontPromotions.passParams(url).toString();
}

function productReturnUrl() {
  var url = new URL(productCatalogUrl());
  url.searchParams.set("voltar", "1");
  return url.toString();
}

function productCartUrl() {
  var url = new URL(productCatalogUrl());
  url.searchParams.set("cart", "open");
  return url.toString();
}

function getProductCartStorageKey() {
  var org = productParam("org");
  var slug = productParam("loja");
  return "azul_online_cart_" + (org ? "org_" + org : "slug_" + String(slug || "").toLowerCase());
}

function normalizeProductCartRows(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.map(function(row) {
    var variation = row.variation || "";
    return {
      product_id: row.product_id || row.id || "",
      name: row.name || "",
      code: row.code || "",
      photo: row.photo || "",
      variation: variation,
      try_on_sizes: storefrontTryOnSizes(row.try_on_sizes, variation),
      quantity: Number(row.quantity || row.qty) || 0,
      price: Number(row.price) || 0,
      regular_price: Number(row.regular_price) || 0
    };
  }).filter(function(row) {
    return row.product_id && row.quantity > 0;
  });
}

function loadProductPageCartFromStorage() {
  try {
    productPageCart = normalizeProductCartRows(JSON.parse(localStorage.getItem(getProductCartStorageKey()) || "[]"));
  } catch (e) {
    productPageCart = [];
  }
}

function saveProductPageCartToStorage() {
  try {
    localStorage.setItem(getProductCartStorageKey(), JSON.stringify(productPageCart.map(function(item) {
      return {
        id: item.product_id,
        product_id: item.product_id,
        name: item.name,
        code: item.code,
        photo: item.photo,
        variation: item.variation,
        try_on_sizes: item.try_on_sizes,
        price: Number(item.price) || 0,
        regular_price: item.regular_price,
        qty: Number(item.quantity) || 0,
        quantity: Number(item.quantity) || 0
      };
    })));
  } catch (e) {}
}

function applyProductBranding(store) {
  store = store || {};
  var color = normalizeProductColor(store.theme_color);
  var logo = String(store.logo_url || "").trim() || "Assets/icon-192.png";
  var font = String(store.font_family || "").trim() || "Arial, Helvetica, sans-serif";

  document.documentElement.style.setProperty("--blue", color);
  document.documentElement.style.setProperty("--blue2", darkenProductColor(color));
  document.documentElement.style.setProperty("--shop-font-family", font);
  document.querySelector('meta[name="theme-color"]').content = color;

  var name = document.getElementById("productStoreName");
  var image = document.getElementById("productStoreLogo");
  if (name) name.textContent = store.store_name || "Loja Azul";
  if (image) image.src = logo;
  renderProductAnnouncement();
  document.title = productItem && productItem.name
    ? productItem.name + " | " + (store.store_name || "Loja")
    : (store.store_name || "Loja Azul");
}

function renderProductAnnouncement() {
  var offer = storefrontPromotions.announcementOffer(productPromotions,storefrontPromotions.id(productParam("oferta")),
    productItem,storefrontDeliveryZones(productStore?.storefront_preferences));
  var action;
  if (offer?.kind === "shipping") action = { open:showProductDeliveryRates };
  else if (offer) {
    var url = new URL(productCatalogUrl());
    url.searchParams.set("oferta",offer.id);
    url.hash = "ofertas";
    action = { href:url.href };
  }
  storefrontPromotions.renderAnnouncement(document.getElementById("storefrontAnnouncement"),offer,action);
}

function productPageUrl(productId, sharedLink) {
  var url = new URL("produto.html", window.location.href);
  var org = productParam("org");
  var slug = productParam("loja");
  if (org) url.searchParams.set("org", org);
  if (slug) url.searchParams.set("loja", slug);
  url.searchParams.set("produto", productId);
  return storefrontPromotions.passParams(url, sharedLink).toString();
}

function productPurchaseAmounts() {
  var subtotal = (Number(productItem.sale_price) || 0) * productQuantity;
  var regular = getProductRegularPrice(productItem) * productQuantity;
  var campaign = storefrontPromotions.lineOffer(productPromotions,productItem,productQuantity);
  var total = campaign?.price ?? subtotal;
  return { regular:regular, subtotal:subtotal, total:total, campaign:campaign };
}

function getProductWhatsAppUrl() {
  if (!productItem || !productStore) return "";
  var phone = String(productStore.whatsapp_phone || "").replace(/\D/g, "").replace(/^00/, "");
  if (!/^[1-9][0-9]{7,14}$/.test(phone)) return "";

  var name = productItem.name || "Produto";
  var reference = productItem.code ? " (ref. " + productItem.code + ")" : "";
  var outOfStock = Number(productItem.stock_shop) <= 0;
  var amounts = productPurchaseAmounts();
  var message = ["Olá! Tenho interesse em " + name + reference + "."];
  if (productSelectedVariation) message.push("Tamanho/opção: " + productSelectedVariation + ".");
  var tryOnSizes = getProductTryOnSizes();
  if (tryOnSizes.length) {
    message.push("Tamanhos para experimentar na entrega: " +
      [productSelectedVariation].concat(tryOnSizes).join(", ") + ".");
  }
  if (!outOfStock) {
    message.push("Quantidade: " + productQuantity);
    if (amounts.regular > amounts.total) {
      message.push("Preço normal dos artigos: " + productMoney(amounts.regular));
      if (amounts.regular > amounts.subtotal) message.push("Promoção dos artigos: −" + productMoney(amounts.regular - amounts.subtotal));
      if (amounts.campaign) message.push(amounts.campaign.offer.name + ": −" + productMoney(amounts.subtotal - amounts.total));
      message.push("Poupança nos artigos: " + productMoney(amounts.regular - amounts.total));
    }
    message.push("Subtotal dos artigos: " + productMoney(amounts.total));
  }
  if (outOfStock) message.push("Podem avisar quando voltar a estar disponível?");
  else if (!productSelectedVariation && storefrontVariations(productItem).length) {
    message.push("Podem confirmar os tamanhos/opções disponíveis e o valor da entrega para o meu bairro?");
  } else {
    var zone = getProductDeliveryZone();
    if (zone) {
      message.push("Bairro: " + zone.name, zone.fee == null ? "Entrega a confirmar."
        : "Entrega: " + productMoney(zone.fee),
      zone.fee == null ? "" : "Total estimado na entrega: " + productMoney(amounts.total + zone.fee));
    } else {
      message.push("Podem confirmar a disponibilidade e o valor da entrega para o meu bairro?");
    }
  }
  var coupon = storefrontPromotions.code(productParam("cupao"));
  var promotion = productPromotions.find(function(offer) {
    return ["sale","flash","bundle"].includes(offer.kind) && storefrontPromotions.matches(offer, productItem);
  });
  if (!outOfStock && (coupon || (promotion && !amounts.campaign))) {
    message.push("Podem confirmar a oferta " + (coupon || promotion.name) + "?");
  }
  message.push(productPageUrl(productItem.id, true));
  return "https://wa.me/" + phone + "?text=" + encodeURIComponent(message.filter(Boolean).join("\n"));
}

function getProductDeliveryZone() {
  var field = document.getElementById("productDeliveryArea");
  var area = field ? field.value : "";
  if (!field) {
    try { area = sessionStorage.getItem(getProductCartStorageKey() + ":delivery"); } catch (error) {}
  }
  return storefrontDeliveryZone(storefrontDeliveryZones(productStore && productStore.storefront_preferences), area);
}

function updateProductDelivery(save, chosenArea) {
  var field = document.getElementById("productDeliveryArea");
  var subtotal = document.getElementById("productOrderTotal");
  if (subtotal) subtotal.textContent = productMoney(productPurchaseAmounts().total);
  if (!field) {
    updateProductWhatsAppLink();
    return;
  }
  if (save) {
    try {
      var key = getProductCartStorageKey();
      var area = chosenArea || field.value;
      sessionStorage.setItem(key + ":delivery", area);
      var draft = JSON.parse(sessionStorage.getItem(key + ":draft") || "null");
      if (draft) {
        draft.shopCustomerArea = area;
        sessionStorage.setItem(key + ":draft", JSON.stringify(draft));
      }
    } catch (error) {}
  }
  var zone = getProductDeliveryZone();
  document.getElementById("productDeliveryTotal").textContent = !zone || zone.fee == null
    ? "Entrega a confirmar"
    : (zone.fee === 0 ? "Entrega grátis" : "Entrega " + productMoney(zone.fee)) +
      " · Total estimado na entrega " + productMoney(productPurchaseAmounts().total + zone.fee);
  var eta = document.getElementById("productDeliveryEta");
  if (eta) eta.textContent = zone ? "Prazo estimado: " + (zone.eta || "a confirmar") : "";
  updateProductWhatsAppLink();
}

function showProductDeliveryRates() {
  storefrontDeliveryRates.open({
    zones:storefrontDeliveryZones(productStore?.storefront_preferences),
    phone:productStore?.whatsapp_phone,
    selected:getProductDeliveryZone()?.name,
    choose:function(zone,area) {
      var field = document.getElementById("productDeliveryArea");
      if (!field) return;
      field.value = zone.name;
      updateProductDelivery(true,area);
      field.focus();
    }
  });
}

function updateProductWhatsAppLink() {
  var links = document.querySelectorAll("#productWhatsAppLink, #productWhatsAppHelp");
  if (!links.length) return;
  var url = getProductWhatsAppUrl();
  links.forEach(function(link) { link.href = url; });
}

function trackProductWhatsAppClick() {
  if (!productItem) return;
  window.storefrontAnalytics?.track("whatsapp_product", productItem.id, true);
  storefrontMeta.track("WhatsAppClick", {
    content_type: "product",
    content_ids: [String(productItem.id)],
    entry_point: "product"
  }, null, true);
}

function orderProductOnWhatsApp(event) {
  if (Number(productItem.stock_shop) > 0 && !validateProductChoiceForCart()) {
    event.preventDefault();
    return;
  }
  trackProductWhatsAppClick();
}

function focusProductSizes() {
  var picker = document.getElementById("tamanhos");
  if (!picker) return;
  picker.scrollIntoView({ block: "start" });
  var choice = picker.querySelector("input:checked") || picker.querySelector("input");
  if (choice) choice.focus({ preventScroll: true });
}

function openSimilarProduct(productId) {
  window.location.href = productPageUrl(productId);
}

function getSimilarProducts() {
  var category = productItem.category;
  return productStoreProducts.filter(function(item) {
    return item.id !== productItem.id;
  }).sort(function(left, right) {
    return Number(right.category === category) - Number(left.category === category);
  }).slice(0, 10);
}

function getProductMediaRows(item) {
  return storefrontProductMediaRows(item);
}

function renderProductMediaElement(media, name, lazy, compact) {
  if (!media || !media.url) {
    return productEscape(String(productItem && productItem.name || "A").charAt(0).toUpperCase());
  }
  var url = productEscape(media.url);
  if (media.type === "video") {
    if (compact) {
      return '<span class="product-video-badge">Vídeo</span>';
    }
    return '<video src="' + url + '" controls playsinline preload="none"></video>';
  }
  var smallScreen = window.matchMedia("(max-width: 720px)").matches;
  var size = compact ? "thumb" : (window.azulStorefrontImageSize || (smallScreen ? "main" : "large"));
  return '<img src="' + productEscape(storefrontImageSize(media.url, size)) + '" alt="' + productEscape(name || "Produto") + '"' +
    (lazy ? ' loading="lazy" fetchpriority="low"' : ' fetchpriority="high"') + ' decoding="async">';
}

function renderSimilarProductMedia(item, name) {
  var media = getProductMediaRows(item)[0] || null;
  if (media && media.type === "video") {
    return '<div class="shop-product-image"><video src="' + productEscape(media.url) + '" muted playsinline loop preload="none"></video></div>';
  }
  if (media && media.url) {
    return '<div class="shop-product-image"><img data-storefront-src="' + productEscape(storefrontImageSize(media.url, "card")) + '" alt="' + name + '" loading="lazy" fetchpriority="low" decoding="async"></div>';
  }
  return '<div class="shop-product-image">' + productEscape(String(item.name || "A").charAt(0).toUpperCase()) + '</div>';
}

function selectProductMedia(index) {
  var rows = getProductMediaRows(productItem);
  productSelectedMediaIndex = Math.max(0, Math.min(Number(index) || 0, rows.length - 1));
  var main = document.querySelector(".product-main-image");
  if (main) main.innerHTML = renderProductMediaElement(rows[productSelectedMediaIndex], productItem.name || "Produto", false);
  var button = document.getElementById("productOpenGallery");
  if (button) button.hidden = rows[productSelectedMediaIndex].type === "video";
  document.querySelectorAll(".product-media-thumb").forEach(function(button, position) {
    var active = position === productSelectedMediaIndex;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
}

function renderProductGallery() {
  var rows = getProductMediaRows(productItem);
  var media = rows[productSelectedMediaIndex];
  var content = document.getElementById("productGalleryContent");
  var zoom = document.getElementById("productGalleryZoom");
  content.classList.remove("is-zoomed");
  zoom.hidden = media.type !== "image";
  (zoom.querySelector("[data-button-label]") || zoom).textContent = "Ampliar";
  zoom.querySelector("use")?.setAttribute("href", storefrontIcons.href("zoom-in"));
  zoom.setAttribute("aria-pressed", "false");
  var src = productEscape(storefrontImageSize(media.url, "large"));
  content.innerHTML = media.type === "image"
    ? '<img src="' + src + '" alt="' + productEscape(productItem.name) + '" decoding="async">'
    : renderProductMediaElement(media, productItem.name, false);
  content.scrollTo(0, 0);
  document.getElementById("productGalleryCount").textContent = (productSelectedMediaIndex + 1) + " / " + rows.length;
  document.querySelectorAll(".product-gallery-toolbar button[aria-label^='Foto']").forEach(function(button) {
    button.hidden = rows.length < 2;
  });
}

function openProductGallery() {
  if (!getProductMediaRows(productItem).length) return;
  renderProductGallery();
  document.getElementById("productGalleryDialog").showModal();
}

function stepProductGallery(delta) {
  var length = getProductMediaRows(productItem).length;
  if (length < 2) return;
  selectProductMedia((productSelectedMediaIndex + delta + length) % length);
  if (document.getElementById("productGalleryDialog").open) renderProductGallery();
}

function toggleProductGalleryZoom() {
  var content = document.getElementById("productGalleryContent");
  var on = content.classList.toggle("is-zoomed");
  var button = document.getElementById("productGalleryZoom");
  (button.querySelector("[data-button-label]") || button).textContent = on ? "Reduzir" : "Ampliar";
  button.querySelector("use")?.setAttribute("href", storefrontIcons.href(on ? "minus" : "zoom-in"));
  button.setAttribute("aria-pressed", String(on));
  if (!on) content.scrollTo(0, 0);
}

function bindProductGalleryGesture(root, selector) {
  var start;
  root.addEventListener("touchstart", function(event) {
    start = null;
    if (event.touches.length !== 1 || !event.target.closest(selector) ||
      event.target.closest("video, .is-zoomed")) return;
    start = { x: event.touches[0].clientX, y: event.touches[0].clientY };
  }, { passive: true });
  root.addEventListener("touchend", function(event) {
    if (!start) return;
    var end = event.changedTouches[0];
    var x = end.clientX - start.x;
    var y = end.clientY - start.y;
    start = null;
    if (Math.abs(x) > 45 && Math.abs(x) > Math.abs(y) * 1.35) stepProductGallery(x < 0 ? 1 : -1);
  }, { passive: true });
}

function renderSimilarProducts() {
  var rows = getSimilarProducts();
  if (!rows.length) return "";

  return '<section class="similar-products-section" id="similares">' +
    '<div class="similar-products-heading">' +
      '<div><span>Continua a descobrir</span><h2>Produtos similares</h2></div>' +
      '<a href="' + productEscape(productReturnUrl()) + '">Ver todo o catalogo</a>' +
    '</div>' +
    '<div class="similar-products-grid">' +
      rows.map(function(item) {
        var id = productEscape(item.id);
        var name = productEscape(item.name || "Produto");
        var category = productEscape(item.category || "Produto");
        var stockStatus = getProductStockStatus(item);
        var isOut = stockStatus.className === "is-out";
        var image = renderSimilarProductMedia(item, name);
        var campaign = storefrontPromotions.unitOffer(productPromotions,item);
        var price = campaign?.price ?? Number(item.sale_price);

        return '<article class="shop-product-card' + (isOut ? ' is-out' : '') + '" tabindex="0" role="link" onclick="openSimilarProduct(\'' + id + '\')" onkeydown="if(event.target===this&&(event.key===\'Enter\'||event.key===\' \')){event.preventDefault();openSimilarProduct(\'' + id + '\')}">' +
          '<div class="shop-product-media-wrap">' +
            image +
            (price > 0 && price < getProductRegularPrice(item) ?
              '<span class="shop-promo-badge" data-similar-discount>' + storefrontDiscountLabel(price, getProductRegularPrice(item)) + '</span>' :
              '<span class="shop-promo-badge" data-similar-discount hidden></span>') +
            '<span class="shop-stock-badge ' + stockStatus.className + '">' + productEscape(stockStatus.label) + '</span>' +
            '<span data-similar-campaign-product="' + id + '"></span>' +
          '</div>' +
          '<div class="shop-product-info">' +
            '<strong title="' + name + '">' + name + '</strong>' +
            '<small title="' + category + '">' + category + '</small>' +
            '<span class="shop-product-stock-text">' + productEscape(stockStatus.text) + '</span>' +
            '<div data-similar-price>' + renderSimilarPrice(item,campaign) + '</div>' +
          '</div>' +
          '<div class="shop-product-actions">' +
            '<button type="button" class="shop-view-btn" tabindex="-1">' + (isOut ? 'Ver produto esgotado' : 'Ver produto') + ' <span aria-hidden="true">&rarr;</span></button>' +
          '</div>' +
        '</article>';
      }).join("") +
    '</div>' +
  '</section>';
}

function renderSimilarPrice(item,campaign) {
  var terms = campaign ? campaign.offer.name + ' · Em 1 artigo' : storefrontPromotions.offerTerms(
    storefrontPromotions.productOffer(productPromotions,item,storefrontPromotions.id(productParam("oferta")),true));
  return renderProductCardPrice(item,campaign) +
    (terms ? '<small class="storefront-offer-card-note">' + productEscape(terms) + '</small>' : "");
}

function renderProductDescription(description) {
  if (!description) return "";
  var excerpt = description.split("\n").slice(0, 8).join("\n");
  var characters = Array.from(excerpt);
  if (characters.length > 420) {
    excerpt = characters.slice(0, 420).join("");
    var lastSpace = excerpt.search(/\s+\S*$/);
    if (lastSpace >= 315) excerpt = excerpt.slice(0, lastSpace);
  }
  excerpt = excerpt.trimEnd();
  var long = excerpt !== description;
  var full = formatStorefrontDescription(description, productEscape);

  return '<section class="product-description-section" id="detalhes" aria-labelledby="productDescriptionTitle">' +
    '<h2 id="productDescriptionTitle">Detalhes do produto</h2><div class="product-description">' +
    (long ? '<div id="productDescriptionExcerpt">' + formatStorefrontDescription(excerpt + "…", productEscape) + '</div>' : '') +
    '<div id="productDescriptionFull"' + (long ? ' hidden' : '') + '>' + full + '</div></div>' +
    (long ? '<button type="button" class="product-description-toggle" id="productDescriptionToggle" aria-expanded="false"' +
      ' aria-controls="productDescriptionFull" onclick="toggleProductDescription(this)">Ver mais</button>' : '') + '</section>';
}

function toggleProductDescription(button) {
  var expanded = button.getAttribute("aria-expanded") === "true";
  document.getElementById("productDescriptionFull").hidden = expanded;
  document.getElementById("productDescriptionExcerpt").hidden = !expanded;
  button.setAttribute("aria-expanded", String(!expanded));
  button.textContent = expanded ? "Ver mais" : "Ver menos";
  if (expanded) button.scrollIntoView({ block: "nearest" });
}

function renderProductOverview(product) {
  var facts = [["Categoria", product.category], ["Referência", product.code]].filter(function(fact) {
    return String(fact[1] ?? "").trim();
  });
  if (!facts.length) return "";
  return '<section class="product-overview" id="informacoes" aria-labelledby="productOverviewTitle">' +
    '<h2 id="productOverviewTitle">Informações gerais</h2><dl>' +
    facts.map(function(fact) {
      return '<div><dt>' + fact[0] + '</dt><dd>' + productEscape(String(fact[1])) + '</dd></div>';
    }).join("") + '</dl></section>';
}

function updateProductSectionLinks() {
  var links = Array.from(document.querySelectorAll(".product-section-links a"));
  var selected = links.find(function(link) { return link.hash === window.location.hash; }) || links[0];
  links.forEach(function(link) {
    if (link === selected) link.setAttribute("aria-current", "location");
    else link.removeAttribute("aria-current");
  });
}

function productTryOnLimit() {
  if (productStore?.storefront_preferences?.try_on_sizes_enabled !== true) return 0;
  var stock = Math.floor(Number(productItem?.stock_shop) || 0);
  return Math.max(0, Math.min(2, stock - 1, storefrontVariations(productItem).length - 1));
}

function getProductTryOnSizes() {
  var limit = productTryOnLimit();
  if (!limit || !productSelectedVariation || productQuantity !== 1) return [];
  var sizes = storefrontTryOnSizes(productSelectedTryOnSizes, productSelectedVariation);
  return storefrontVariations(productItem).filter(function(label) { return sizes.includes(label); }).slice(0, limit);
}

function renderProductTryOn(variations) {
  if (!productTryOnLimit()) return "";
  return '<details class="product-try-on" id="productTryOn"' + (getProductTryOnSizes().length ? ' open' : '') + '>' +
    '<summary>Experimentar tamanhos na entrega</summary>' +
    '<p id="productTryOnHelp"></p>' +
    '<fieldset class="product-try-on-options" aria-describedby="productTryOnHelp">' +
      '<legend class="storefront-visually-hidden">Tamanhos adicionais para experimentar</legend>' +
      '<div class="product-variation-list">' + variations.map(function(label) {
        var escaped = productEscape(label);
        return '<label class="product-variation-option"><input type="checkbox" name="product-try-on-size" value="' + escaped +
          '" onchange="selectProductTryOnSize(this)"><span>' + escaped + '</span></label>';
      }).join("") + '</div>' +
    '</fieldset></details>';
}

function updateProductTryOnOptions() {
  var selected = getProductTryOnSizes();
  productSelectedTryOnSizes = selected;
  var picker = document.getElementById("productTryOn");
  if (picker) {
    var limit = productTryOnLimit();
    var hint = limit === 1 ? "Escolhe mais um tamanho." : "Escolhe até dois tamanhos adicionais.";
    var help = document.getElementById("productTryOnHelp");
    help.textContent = !productSelectedVariation ? "Escolhe primeiro o teu tamanho preferido." :
      productQuantity !== 1 ? "Disponível para encomendas de uma unidade deste artigo." :
        hint + " Pagas apenas a unidade que fica contigo.";
    picker.querySelectorAll("input").forEach(function(input) {
      var preferred = input.value.toLowerCase() === productSelectedVariation.toLowerCase();
      input.checked = selected.includes(input.value);
      input.disabled = preferred || !productSelectedVariation || productQuantity !== 1 ||
        (!input.checked && selected.length >= limit);
      input.parentElement.hidden = preferred;
    });
  }
  var increase = document.getElementById("productQuantityIncrease");
  if (increase) increase.disabled = selected.length > 0;
}

function selectProductTryOnSize(input) {
  if (input.checked) productSelectedTryOnSizes.push(input.value);
  else productSelectedTryOnSizes = productSelectedTryOnSizes.filter(function(size) { return size !== input.value; });
  updateProductTryOnOptions();
  updateProductWhatsAppLink();
}

function renderProductDetail() {
  var container = document.getElementById("productDetail");
  if (!container || !productItem) return;

  var name = productEscape(productItem.name || "Produto");
  var category = productEscape(productItem.category || "Produto");
  var description = renderProductDescription(String(productItem.description || "").replace(/\r\n?/g, "\n").trim());
  var overview = renderProductOverview(productItem);
  var price = Number(productItem.sale_price) || 0;
  var stock = Number(productItem.stock_shop) || 0;
  var isOut = stock <= 0;
  var stockStatus = getProductStockStatus(productItem);
  var variations = storefrontVariations(productItem);
  var preferences = productStore && productStore.storefront_preferences || {};
  var categoryKey = String(productItem.category || "").trim().toLowerCase();
  var guide = Array.isArray(preferences.size_guides) && preferences.size_guides.find(function(row) {
    return row && typeof row.instructions === "string" && String(row.category || "").trim().toLowerCase() === categoryKey;
  });
  document.getElementById("productSizeGuideText").textContent = guide ? guide.instructions : "";
  var zones = storefrontDeliveryZones(preferences);
  var selectedZone = getProductDeliveryZone();
  var mediaRows = getProductMediaRows(productItem);
  if (productSelectedMediaIndex >= mediaRows.length) productSelectedMediaIndex = 0;
  var currentMedia = mediaRows[productSelectedMediaIndex] || null;

  if (!variations.includes(productSelectedVariation)) {
    productSelectedVariation = variations.length === 1 ? variations[0] : "";
  }
  var whatsappUrl = getProductWhatsAppUrl();

  var image = renderProductMediaElement(currentMedia, productItem.name || "Produto", false);
  var thumbs = mediaRows.length > 1
    ? '<div class="product-media-thumbs">' + mediaRows.map(function(media, index) {
        return '<button type="button" class="product-media-thumb' + (index === productSelectedMediaIndex ? ' is-active' : '') + '" onclick="selectProductMedia(' + index + ')" aria-label="Ver media ' + (index + 1) + '" aria-pressed="' + (index === productSelectedMediaIndex) + '">' +
          renderProductMediaElement(media, productItem.name || "Produto", true, true) +
        '</button>';
      }).join("") + '</div>'
    : "";
  var variationOptions = variations.map(function(label) {
    var escapedLabel = productEscape(label);
    return '<label class="product-variation-option"><input type="radio" name="product-variation" value="' + escapedLabel + '"' +
      (label === productSelectedVariation ? ' checked' : '') + ' onchange="selectProductVariation(this.value)">' +
      '<span>' + escapedLabel + '</span></label>';
  }).join("");

  var whatsappAction = whatsappUrl ? '<div class="product-whatsapp-dock">' +
    '<a class="product-whatsapp-button" id="productWhatsAppLink" href="' + productEscape(whatsappUrl) +
    '" target="_blank" rel="noopener noreferrer" onclick="orderProductOnWhatsApp(event)">' +
    '<span class="storefront-icon-label">' + storefrontIcons.svg("message-circle") +
    (isOut ? 'Perguntar disponibilidade' : 'Pedir pelo WhatsApp') + '</span></a></div>' : '';
  var quantityControl = '<fieldset class="product-fieldset"><legend>Quantidade</legend>' +
    '<div class="product-quantity"><button type="button" onclick="changeProductQuantity(-1)" aria-label="Diminuir quantidade">' + storefrontIcons.svg("minus") + '</button>' +
    '<strong id="productQuantity">' + productQuantity + '</strong>' +
    '<button type="button" id="productQuantityIncrease" onclick="changeProductQuantity(1)" aria-label="Aumentar quantidade">' + storefrontIcons.svg("plus") + '</button></div></fieldset>';
  var orderTotal = '<div class="product-order-summary"><span>Subtotal</span><strong id="productOrderTotal">' +
    productMoney(productQuantity * price) + '</strong></div>';
  var addButton = '<button type="button" class="product-cart-add-button" id="productCartAddButton" data-cart-add onclick="addProductToPageCart()"' +
    (isOut ? ' disabled' : ' aria-label="Adicionar ao carrinho"') + '>' +
    (isOut ? 'Produto esgotado' : '<span class="storefront-icon-label">' + storefrontIcons.svg("shopping-bag") +
      '<strong><span class="product-cart-action-label">Adicionar</span><span class="product-cart-full-label"> ao carrinho</span></strong></span>') + '</button>';
  var buyButton = isOut ? '' : '<button type="button" class="product-buy-button" onclick="goToProductCheckout(true)"><span class="storefront-icon-label">Comprar agora' + storefrontIcons.svg("arrow-right") + '</span></button>';
  var purchaseNotice = '<p class="product-form-error product-purchase-notice" id="productFormError" role="alert"></p>';
  var productMeta = '<div class="product-meta-line">' +
    (productItem.code ? '<span>Ref. ' + productEscape(productItem.code) + '</span>' : '') +
    '<span class="' + stockStatus.className + '">' + productEscape(stockStatus.text) + '</span></div>';

  var delivery = !isOut && zones.length ? '<div class="product-delivery-quote">' +
    '<label for="productDeliveryArea">' + storefrontIcons.svg("map-pin") + ' Entrega no bairro</label><select id="productDeliveryArea" onchange="updateProductDelivery(true)">' +
    '<option value="">Escolher bairro</option>' + zones.map(function(zone) {
      return '<option value="' + productEscape(zone.name) + '"' + (selectedZone && selectedZone.name === zone.name ? ' selected' : '') + '>' +
        productEscape(zone.name + (zone.municipality ? " · " + zone.municipality : "")) + '</option>';
    }).join("") + '</select><output id="productDeliveryTotal" for="productDeliveryArea"></output>' +
    '<output class="product-delivery-eta" id="productDeliveryEta" for="productDeliveryArea"></output></div>' : '';
  var deliveryRates = isOut ? '' : '<button type="button" class="storefront-delivery-link" onclick="showProductDeliveryRates()" aria-haspopup="dialog">' +
    storefrontIcons.svg("truck") + 'Ver tarifas de entrega</button>';
  var deliveryInfo = whatsappUrl || deliveryRates ? '<div class="product-delivery-panel" id="entrega">' +
    (whatsappUrl && !isOut ? '<div class="storefront-cod-copy">' +
      '<span class="storefront-cod-icon" aria-hidden="true">' + storefrontIcons.svg("hand-coins") + '</span><div><strong>Pagamento na entrega</strong>' +
      '<small>Pague quando receber a encomenda.</small></div></div>' : '') + deliveryRates + delivery + whatsappAction + '</div>' : '';
  var similar = renderSimilarProducts();
  var sections = (description ? '<a href="#detalhes">' + storefrontIcons.svg("file-text") + 'Detalhes</a>' : '') +
    (overview ? '<a href="#informacoes">' + storefrontIcons.svg("info") + 'Informações gerais</a>' : '') +
    (deliveryInfo ? '<a href="#entrega">' + storefrontIcons.svg("truck") + 'Entrega e apoio</a>' : '') +
    (similar ? '<a href="#similares">' + storefrontIcons.svg("layout-grid") + 'Produtos similares</a>' : '');

  container.innerHTML =
    '<nav class="storefront-breadcrumb" aria-label="Localização"><a href="' + productEscape(productReturnUrl()) +
      '">Catálogo</a><span aria-hidden="true">/</span><span>' + category + '</span></nav>' +
    '<div class="storefront-campaign-region" data-campaign-slot="product-top" hidden></div>' +
    '<div class="product-layout">' +
      '<div class="product-media' + (thumbs ? ' has-thumbnails' : '') + '">' +
        '<div class="product-main-image">' + image + '</div>' +
        (mediaRows.some(function(media) { return media.type === "image"; })
          ? '<button type="button" id="productOpenGallery" class="product-open-gallery" onclick="openProductGallery()"' +
            (currentMedia.type === "image" ? '' : ' hidden') + '><span class="storefront-icon-label">' + storefrontIcons.svg("zoom-in") + 'Ver foto maior</span></button>' : '') +
        thumbs +
      '</div>' +
      '<div class="product-summary">' +
        '<span class="product-collection">' + category + '</span>' +
        '<h1 class="product-title">' + name + '</h1>' +
        '<div id="productPublishedPrice">' + renderProductPriceBlock(productItem) + '</div>' +
        '<div class="storefront-campaign-region" id="productPromotion" data-campaign-slot="product-price" hidden></div>' +
        '<p class="storefront-offer-stock" id="productPromotionStock" hidden></p>' +
        productMeta +
        deliveryInfo +
        (variationOptions ? '<fieldset id="tamanhos" class="product-fieldset product-variation-fieldset" aria-describedby="productSizeError">' +
          '<legend>Tamanhos / opções</legend>' + (guide ? '<button type="button" class="product-size-guide-link" onclick="document.getElementById(\'productSizeGuideDialog\').showModal()"><span class="storefront-icon-label">' + storefrontIcons.svg("ruler") + 'Guia de tamanhos</span></button>' : '') +
          '<div class="product-variation-list">' + variationOptions + '</div>' +
          '<p class="product-size-error" id="productSizeError" role="alert"></p>' +
          renderProductTryOn(variations) +
          (whatsappUrl && !isOut ? '<a class="product-size-help" id="productWhatsAppHelp" href="' + productEscape(whatsappUrl) +
            '" target="_blank" rel="noopener noreferrer" onclick="trackProductWhatsAppClick()">Dúvidas sobre o tamanho?</a>' : '') +
          '</fieldset>' : '') +
      '</div>' +
      '<section class="product-purchase" aria-label="Encomendar">' +
        '<div class="storefront-campaign-region" data-campaign-slot="product-buy" hidden></div>' +
        (isOut ? '' : '<div class="product-purchase-parameters">' + quantityControl + '</div>') +
        '<div class="product-purchase-actions' + (isOut ? ' is-sold-out' : '') + '">' + purchaseNotice + orderTotal + addButton + buyButton + '</div>' +
        '<p class="storefront-visually-hidden" id="productCartStatus" role="status"></p></section>' +
    '</div>' +
    (sections ? '<div class="product-info-panel">' +
      '<nav class="product-section-links" aria-label="Nesta ficha">' + sections + '</nav>' +
      (description || overview ? '<div class="product-info-content">' + description + overview + '</div>' : '') +
      '</div>' : '') +
    '<div class="storefront-campaign-region" data-campaign-slot="product-end" hidden></div>' + similar;
  updateProductSectionLinks();
  updateProductTryOnOptions();
  storefrontObserveImages(container);
  updateProductDelivery(false);
  renderProductPromotions();
  renderProductCartState();
}

function renderProductPromotions() {
  var root = document.getElementById("productDetail");
  if (!productItem) return;
  renderProductAnnouncement();
  var stock = root.querySelector("#productPromotionStock");
  if (!stock) return;
  root.querySelector("#productPublishedPrice").innerHTML = renderProductPriceBlock(productItem);
  stock.textContent = storefrontPromotions.stock(productPromotions, productItem);
  stock.hidden = !stock.textContent;
  var selected = storefrontPromotions.id(productParam("oferta"));
  root.querySelectorAll("[data-similar-campaign-product]").forEach(function(node) {
    var item = productStoreProducts.find(function(row) { return row.id === node.dataset.similarCampaignProduct; });
    var offer = item && storefrontPromotions.productOffer(productPromotions, item, selected);
    node.innerHTML = storefrontPromotions.cardBadges(offer, offer?.id === selected);
    if (!item) return;
    var campaign = storefrontPromotions.unitOffer(productPromotions,item);
    var card = node.closest(".shop-product-card");
    card.querySelector("[data-similar-price]").innerHTML = renderSimilarPrice(item,campaign);
    var price = campaign?.price ?? Number(item.sale_price);
    var regular = getProductRegularPrice(item);
    var label = card.querySelector("[data-similar-discount]");
    label.hidden = !(price > 0 && regular > price);
    label.textContent = label.hidden ? "" : storefrontDiscountLabel(price,regular);
  });
  root.querySelectorAll("[data-campaign-slot]").forEach(function(node) {
    var slot = node.dataset.campaignSlot;
    var offer = Number(productItem.stock_shop) > 0 && storefrontPromotions.offersAt(productPromotions,slot,productItem)[0];
    node.hidden = !offer;
    if (!offer) { node.replaceChildren(); return; }
    var url = new URL(productCatalogUrl());
    url.searchParams.set("oferta",offer.id);
    url.hash = "ofertas";
    node.innerHTML = storefrontPromotions.paintBanner(offer,{ href:url.href },["product-price","product-buy"].includes(slot));
  });
  storefrontPromotions.tick(root,productPromotionsOffset);
}

async function loadProductPromotions() {
  try {
    var data = await storefrontPromotions.load(productStore.organization_id);
    productPromotions = data.offers;
    productPromotionsOffset = data.offset;
    renderProductPromotions();
    updateProductDelivery(false);
    refreshProductCartQuote();
    clearInterval(productPromotionsTimer);
    if (productPromotions.some(function(offer) { return offer.ends_at; })) {
      productPromotionsTimer = setInterval(function() {
        if (document.hidden) return;
        var remaining = productPromotions.filter(function(offer) {
          return !offer.ends_at || Date.parse(offer.ends_at) > Date.now()+productPromotionsOffset;
        });
        if (remaining.length !== productPromotions.length) {
          productPromotions = remaining;
          renderProductPromotions();
          updateProductDelivery(false);
          refreshProductCartQuote();
          loadProductPromotions();
        }
        var root = document.getElementById("productDetail");
        if (root) storefrontPromotions.tick(root,productPromotionsOffset);
      },1000);
    }
  } catch (error) {}
}

function selectProductVariation(label) {
  productSelectedVariation = label || "";
  var sizeError = document.getElementById("productSizeError");
  if (sizeError) sizeError.textContent = "";
  updateProductTryOnOptions();
  updateProductWhatsAppLink();
  setProductFormError("");
  if (productAddAfterSize && productSelectedVariation) {
    productAddAfterSize = false;
    if (!document.getElementById("productTryOn")?.open) addProductToPageCart(false, true);
  }
}

function changeProductQuantity(delta) {
  if (!productItem || (delta > 0 && getProductTryOnSizes().length)) return;
  var next = Math.max(1, productQuantity + Number(delta || 0));
  if (productStore && productStore.show_stock) {
    var stock = Number(productItem.stock_shop) || 0;
    if (stock > 0) next = Math.min(stock, next);
  }
  if (next !== productQuantity) setProductFormError("");
  productQuantity = next;
  var qty = document.getElementById("productQuantity");
  var total = document.getElementById("productOrderTotal");
  if (qty) qty.textContent = String(productQuantity);
  if (total) total.textContent = productMoney(productQuantity * (Number(productItem.sale_price) || 0));
  updateProductTryOnOptions();
  updateProductDelivery(false);
}

function getCurrentProductCartItem() {
  var photo = getProductMediaRows(productItem).find(function(media) { return media.type === "image"; });
  return {
    product_id: productItem.id,
    name: productItem.name || "Produto",
    code: productItem.code || "",
    photo: storefrontCartThumbnail(photo && photo.url),
    variation: productSelectedVariation || "",
    try_on_sizes: getProductTryOnSizes(),
    quantity: productQuantity,
    regular_price: getProductRegularPrice(productItem),
    price: Number(productItem.sale_price) || 0
  };
}

function validateProductChoiceForCart(addAfterSize) {
  if (!productItem) return false;
  var variations = storefrontVariations(productItem);
  if (variations.length && !productSelectedVariation) {
    productAddAfterSize = !!addAfterSize;
    var sizeError = document.getElementById("productSizeError");
    if (sizeError) sizeError.textContent = addAfterSize
      ? "Escolha um tamanho para adicionar ao carrinho."
      : "Escolha um tamanho para continuar.";
    focusProductSizes();
    return false;
  }
  return true;
}

function getProductCartUnitsToBring(productId) {
  return productPageCart.reduce(function(quantity, item) {
    return String(item.product_id) === String(productId) ? quantity + item.quantity + item.try_on_sizes.length : quantity;
  }, 0);
}

function addProductToPageCart(checkout, afterSize) {
  if (!validateProductChoiceForCart(!checkout)) {
    if (!checkout && !afterSize && productItem) window.storefrontAnalytics?.track("add_click", productItem.id);
    return false;
  }

  var item = getCurrentProductCartItem();
  var key = productCartItemKey(item);
  if (!checkout && storefrontCartNotice.recentlyAdded(key)) return false;
  if (!checkout && !afterSize) window.storefrontAnalytics?.track("add_click", item.product_id);
  loadProductPageCartFromStorage();
  var existing = productPageCart.find(function(cartItem) {
    return productCartItemKey(cartItem) === key;
  });
  if (existing && item.try_on_sizes.length) {
    if (!checkout) renderProductCartState(true);
    return true;
  }
  if (checkout && existing) {
    item.quantity = Math.max(0, item.quantity - existing.quantity);
    if (!item.quantity) return true;
  }
  var inCart = getProductCartUnitsToBring(item.product_id);
  var stock = Math.max(Number(productItem.stock_shop) || 0, 0);
  if (inCart + item.quantity + item.try_on_sizes.length > stock) {
    var remaining = stock - inCart;
    var message = "A quantidade escolhida excede o stock disponível.";
    if (remaining <= 0) {
      message = stock ? "Já tens o máximo disponível deste artigo no carrinho." : "Este artigo está esgotado.";
    } else if (productStore && productStore.show_stock) {
      message = "Podes adicionar mais " + remaining + (remaining === 1 ? " unidade deste artigo." : " unidades deste artigo.");
    }
    if (item.try_on_sizes.length && remaining > 0) {
      message = "O stock não chega para levar todos os tamanhos escolhidos. Seleciona menos tamanhos para experimentar.";
    }
    setProductFormError(message);
    return false;
  }

  if (existing) {
    existing.quantity += item.quantity;
    existing.price = item.price;
    existing.regular_price = item.regular_price;
  } else {
    productPageCart.push(item);
  }

  var addedTotal = productPurchaseAmounts();
  productQuantity = 1;
  var qty = document.getElementById("productQuantity");
  var total = document.getElementById("productOrderTotal");
  if (qty) qty.textContent = "1";
  if (total) total.textContent = productMoney(Number(productItem.sale_price) || 0);
  updateProductTryOnOptions();
  updateProductDelivery(false);
  saveProductPageCartToStorage();
  renderProductCartState(!checkout);
  if (!checkout) {
    storefrontCartNotice.show(key, item, productMoney(addedTotal.total) +
      (addedTotal.campaign ? " · " + addedTotal.campaign.offer.name + " no carrinho" : ""),
      openProductCartPopup, goToProductCheckout);
  }
  window.storefrontAnalytics?.track("cart_add", item.product_id, !!checkout);
  storefrontMeta.track("AddToCart", storefrontMeta.commerce([item], item.quantity * item.price));
  return true;
}

function getProductPageCartTotalOnly() {
  return productPageCart.reduce(function(sum, item) {
    return sum + ((Number(item.price) || 0) * (Number(item.quantity) || 0));
  }, 0);
}

function getProductPageCartQty() {
  return productPageCart.reduce(function(sum, item) {
    return sum + (Number(item.quantity) || 0);
  }, 0);
}

function productCartItemKey(item) {
  var variation = String(item.variation || "");
  return JSON.stringify([String(item.product_id || ""), variation, storefrontTryOnSizes(item.try_on_sizes, variation).sort()]);
}

function ensureProductCartPopup() {
  var popup = document.getElementById("productCartPopup");
  if (popup) return popup;

  popup = document.createElement("aside");
  popup.id = "productCartPopup";
  popup.className = "product-cart-popup";
  popup.hidden = true;
  popup.inert = true;
  popup.setAttribute("aria-label", "Carrinho");
  popup.setAttribute("aria-live", "polite");
  document.body.appendChild(popup);
  return popup;
}

function openProductCartPopup() {
  storefrontCartNotice.hide();
  loadProductPageCartFromStorage();
  var popup = ensureProductCartPopup();
  renderProductCartState();
  popup.hidden = false;
  popup.inert = false;
  refreshProductCartQuote();
  popup.classList.remove("is-closing");
  document.getElementById("productHeaderCart").setAttribute("aria-expanded", "true");
  requestAnimationFrame(function() {
    if (popup.inert) return;
    popup.classList.add("is-open");
    popup.querySelector(".product-cart-popup-close").focus({ preventScroll: true });
  });
}

function closeProductCartPopup() {
  var popup = document.getElementById("productCartPopup");
  if (!popup) return;
  popup.classList.remove("is-open");
  popup.classList.add("is-closing");
  var trigger = document.getElementById("productHeaderCart");
  trigger.setAttribute("aria-expanded", "false");
  if (popup.contains(document.activeElement)) {
    trigger.focus({ preventScroll: true });
  }
  popup.inert = true;
  setTimeout(function() {
    if (!popup.classList.contains("is-closing")) return;
    popup.hidden = true;
    popup.classList.remove("is-closing");
  }, 220);
}

function toggleProductHeaderCart() {
  var trigger = document.getElementById("productHeaderCart");
  if (trigger.getAttribute("aria-expanded") === "true") closeProductCartPopup();
  else openProductCartPopup();
}

function goToProductCheckout(buyCurrent) {
  loadProductPageCartFromStorage();
  if (buyCurrent ? !addProductToPageCart(true) : !productPageCart.length) return;
  var url = new URL(productCartUrl());
  url.searchParams.set("checkout", "1");
  window.location.href = url.toString();
}

function changeProductCartItemQty(key, delta) {
  var item = productPageCart.find(function(row) {
    return productCartItemKey(row) === key;
  });
  if (!item || (delta > 0 && item.try_on_sizes.length)) return;
  var product = productStoreProducts.find(function(row) { return row.id === item.product_id; });
  var quantity = getProductCartUnitsToBring(item.product_id);
  if (delta > 0 && product && quantity + delta > Number(product.stock_shop || 0)) {
    var notice = document.getElementById("productCartStockNotice");
    if (notice) notice.textContent = "Não há stock para aumentar a quantidade.";
    return;
  }
  item.quantity = Math.max(0, (Number(item.quantity) || 0) + delta);
  if (item.quantity <= 0) {
    productPageCart = productPageCart.filter(function(row) {
      return productCartItemKey(row) !== key;
    });
  }
  saveProductPageCartToStorage();
  renderProductCartState();
}

function removeProductCartItem(key) {
  productPageCart = productPageCart.filter(function(row) {
    return productCartItemKey(row) !== key;
  });
  saveProductPageCartToStorage();
  renderProductCartState();
}

function renderProductCartPopup() {
  var popup = ensureProductCartPopup();
  var qty = getProductPageCartQty();

  if (!qty) {
    popup.innerHTML =
      '<div class="product-cart-popup-head">' +
        '<div><span>Carrinho</span><strong>Sem produtos</strong></div>' +
        '<button type="button" class="product-cart-popup-close" onclick="closeProductCartPopup()" aria-label="Fechar">' + storefrontIcons.svg("x") + '</button>' +
      '</div>' +
      '<div class="product-cart-popup-empty">Adiciona um produto para continuar a compra.</div>';
    return;
  }

  var rows = productPageCart.map(function(item) {
    var key = productEscape(productCartItemKey(item));
    var meta = [item.code, item.variation].filter(Boolean).join(" | ");
    var tryOn = item.try_on_sizes.length ? '<small>Experimentar na entrega: ' +
      productEscape([item.variation].concat(item.try_on_sizes).join(", ")) + '</small>' : '';
    return '<div class="product-cart-popup-item">' +
      '<span class="storefront-cart-thumbnail">' + (item.photo ? '<img src="' + productEscape(item.photo) + '" alt="" loading="lazy" decoding="async">' :
        productEscape(String(item.name || "").charAt(0).toUpperCase())) + '</span>' +
      '<div class="product-cart-popup-main">' +
        '<strong title="' + productEscape(item.name) + '">' + productEscape(item.name) + '</strong>' +
        '<small>' + (meta ? productEscape(meta) + ' | ' : '') +
          (item.regular_price > item.price ? '<del>' + productMoney(item.regular_price) + '</del> ' : '') +
          productMoney(item.price) + '</small>' +
        tryOn +
      '</div>' +
      '<div class="product-cart-popup-actions">' +
        '<button type="button" data-cart-key="' + key + '" onclick="changeProductCartItemQty(this.dataset.cartKey, -1)" aria-label="Diminuir">' + storefrontIcons.svg("minus") + '</button>' +
        '<b>' + (Number(item.quantity) || 0) + '</b>' +
        '<button type="button" data-cart-key="' + key + '" onclick="changeProductCartItemQty(this.dataset.cartKey, 1)" aria-label="Aumentar"' +
          (item.try_on_sizes.length ? ' disabled' : '') + '>' + storefrontIcons.svg("plus") + '</button>' +
      '</div>' +
      '<strong class="product-cart-popup-total">' + productMoney((Number(item.price) || 0) * (Number(item.quantity) || 0)) + '</strong>' +
      '<button type="button" class="product-cart-popup-remove" data-cart-key="' + key + '" onclick="removeProductCartItem(this.dataset.cartKey)" aria-label="Remover">' + storefrontIcons.svg("trash-2") + '</button>' +
    '</div>';
  }).join("");

  popup.innerHTML =
    '<div class="product-cart-popup-head">' +
      '<div><span>Carrinho</span><strong>' + qty + (qty === 1 ? ' produto' : ' produtos') + '</strong></div>' +
      '<button type="button" class="product-cart-popup-close" onclick="closeProductCartPopup()" aria-label="Fechar">' + storefrontIcons.svg("x") + '</button>' +
    '</div>' +
    '<div class="product-cart-popup-list">' + rows + '</div>' +
    '<div class="product-form-error" id="productCartStockNotice" role="alert"></div>' +
    '<div class="product-cart-popup-footer">' +
      '<span>Subtotal dos produtos</span>' +
      '<div><del id="productCartOriginalSubtotal" hidden></del> ' +
      '<strong id="productCartNetSubtotal">' + productMoney(getProductPageCartTotalOnly()) + '</strong></div>' +
    '</div>' +
    '<div class="storefront-cart-savings product-cart-popup-footer" id="productCartSavings" hidden></div>' +
    '<button type="button" class="product-cart-popup-checkout" onclick="goToProductCheckout()"><span class="storefront-icon-label">Continuar pedido' + storefrontIcons.svg("arrow-right") + '</span></button>';
}

async function refreshProductCartQuote() {
  var request = ++productCartPromoRequest;
  var popup = document.getElementById("productCartPopup");
  var footer = document.getElementById("productCartSavings");
  if (!popup || popup.inert || !footer || !productStore) return;
  var original = productPageCart.reduce(function(sum,item) {
    return sum + Math.max(item.regular_price,item.price) * item.quantity;
  },0);
  var subtotal = getProductPageCartTotalOnly();
  var coupon = productParam("cupao");
  try { coupon ||= sessionStorage.getItem(getProductCartStorageKey() + ":coupon"); } catch (error) {}
  coupon = storefrontPromotions.code(coupon);
  function show(discount,names) {
    var savings = original - subtotal + discount;
    var total = document.getElementById("productCartNetSubtotal");
    var oldTotal = document.getElementById("productCartOriginalSubtotal");
    oldTotal.textContent = savings ? productMoney(original) : "";
    oldTotal.hidden = !savings;
    footer.hidden = !savings;
    footer.textContent = savings ? "Poupa " + productMoney(savings) + (names.length ? " · " + names.join(" + ") : "") : "";
    total.textContent = productMoney(subtotal - discount);
  }
  show(0,[]);
  if (!coupon && !productPromotions.some(function(offer) { return ["sale","flash","bundle"].includes(offer.kind); })) return;
  try {
    var quote = await storefrontRpc("quote_storefront_campaigns",{
      p_org_id:productStore.organization_id, p_area:null, p_code:coupon || null,
      p_campaign:storefrontPromotions.id(productParam("oferta")) || null,
      p_items:productPageCart.map(function(item) {
        return {product_id:item.product_id,quantity:item.quantity,expected_price:item.price};
      })
    },AbortSignal.timeout(6500));
    if (request !== productCartPromoRequest || popup.inert || !footer.isConnected) return;
    var names = (quote?.awards || []).filter(function(award) { return Number(award.discount) > 0; })
      .map(function(award) { return award.name; });
    show(Number(quote?.discount) || 0,names);
  } catch (error) {}
}

function renderProductCartState(justAdded) {
  var qty = getProductPageCartQty();
  storefrontRenderCartCount("productHeaderCartCount", qty);
  if (document.getElementById("productCartPopup")) {
    renderProductCartPopup();
    refreshProductCartQuote();
  }
  setProductFormError("");
  if (!justAdded) return;

  var status = document.getElementById("productCartStatus");
  var button = document.getElementById("productCartAddButton");
  var label = button.querySelector(".product-cart-action-label");
  status.textContent = "Adicionado ao carrinho. " + qty + (qty === 1 ? " produto." : " produtos.");
  button.classList.add("just-added");
  if (label) label.textContent = "Adicionado";
  var icon = button.querySelector("use");
  if (icon) icon.setAttribute("href", storefrontIcons.href("check"));
  clearTimeout(productCartFeedbackTimer);
  productCartFeedbackTimer = setTimeout(function() {
    button.classList.remove("just-added");
    if (label) label.textContent = "Adicionar";
    if (icon) icon.setAttribute("href", storefrontIcons.href("shopping-bag"));
  }, 1600);
}

function setProductFormError(message) {
  var error = document.getElementById("productFormError");
  if (!error) return;
  error.textContent = message || "";
  if (message) document.getElementById("productCartAddButton").classList.remove("just-added");
}

function renderProductLoadError(container, message, canRetry) {
  container.innerHTML = '<div class="product-error"><p role="status">' + productEscape(message) + '</p>' +
    '<div class="product-error-actions">' +
      (canRetry ? '<button type="button" data-product-retry>Tentar novamente</button>' : '') +
      '<a href="' + productEscape(productReturnUrl()) + '">Voltar ao catálogo</a>' +
    '</div></div>';
}

async function loadProductPage(retry) {
  var container = document.getElementById("productDetail");
  var productId = productParam("produto");
  var org = productParam("org");
  var slug = productParam("loja");

  if (!productId || (!org && !slug)) {
    renderProductLoadError(container, "Link do produto inválido.", false);
    return;
  }

  try {
    var choosingSize = window.location.hash === "#tamanhos";
    var data = retry || choosingSize ? null : readStorefrontCache(org, slug, productId);
    if (!data) {
      if (!retry) data = await window.azulStorefrontStart;
      if (!data) data = await fetchStorefront(org, slug, productId);
      if (data.ok) writeStorefrontCache(org, slug, productId, data);
    }
    if (!data.ok) {
      renderProductLoadError(container, "Loja indisponível.", false);
      return;
    }
    productStore = data.store || {};
    productStoreProducts = Array.isArray(data.products) ? data.products : [];
    productItem = productStoreProducts.find(function(item) {
      return String(item.id) === productId;
    });

    if (!productItem) {
      renderProductLoadError(container, "Produto indisponível nesta loja.", false);
      return;
    }

    productSelectedMediaIndex = 0;
    loadProductPageCartFromStorage();
    applyProductBranding(productStore);
    renderProductDetail();
    loadProductPromotions();
    storefrontMeta.activate(productStore, productItem);
    if (choosingSize) {
      var addingFromCatalogue = productParam("adicionar") === "1";
      if (addingFromCatalogue) {
        var productUrl = new URL(window.location.href);
        productUrl.searchParams.delete("adicionar");
        history.replaceState(history.state, "", productUrl);
      }
      if (addingFromCatalogue && Number(productItem.stock_shop) > 0 && !productSelectedVariation) {
        validateProductChoiceForCart(true);
      } else {
        focusProductSizes();
      }
    }
    else if (["#detalhes", "#informacoes", "#entrega", "#similares"].includes(window.location.hash)) {
      document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
    }
  } catch (e) {
    renderProductLoadError(container, "Não foi possível carregar a ficha do produto.", true);
  }
}

window.addEventListener("storage", async function(event) {
  if (event.key !== "azul_online_store_updated" || !productStore || !productItem) return;
  try {
    var update = JSON.parse(event.newValue || "{}");
    if (update.campaigns_changed && update.organization_id === productStore.organization_id) {
      loadProductPromotions();
      return;
    }
    var preferencesChanged = update.delivery_zones_changed || update.try_on_sizes_changed;
    if (update.organization_id !== productStore.organization_id ||
      (update.product_id !== productItem.id && !preferencesChanged)) return;
    var request = ++productSizeRefresh;
    var org = productParam("org");
    var slug = productParam("loja");
    var productId = productItem.id;
    var data = await fetchStorefront(org, slug, productId);
    if (!data.ok || request !== productSizeRefresh) return;
    var next = data.products.find(function(item) { return item.id === productId; });
    if (!next) return;
    writeStorefrontCache(org, slug, productId, data);
    if (preferencesChanged) {
      productStore.storefront_preferences = data.store?.storefront_preferences;
      renderProductDetail();
      return;
    }
    if (JSON.stringify(storefrontVariations(next)) === JSON.stringify(storefrontVariations(productItem))) return;
    productItem.variation = next.variation;
    productItem.variations = next.variations;
    renderProductDetail();
  } catch (error) {}
});

document.addEventListener("DOMContentLoaded", function() {
  if (document.getElementById("productCatalogueLink")) document.getElementById("productCatalogueLink").href = productReturnUrl();
  document.getElementById("productBrandLink").href = productReturnUrl();
  var mobileBack = document.getElementById("productMobileBack");
  if (mobileBack) mobileBack.href = productReturnUrl();
  var detail = document.getElementById("productDetail");
  window.addEventListener("hashchange", updateProductSectionLinks);
  bindProductGalleryGesture(detail, ".product-main-image");
  detail.addEventListener("click", function(event) {
    if (event.target.matches("[data-product-retry]")) {
      event.target.disabled = true;
      event.target.textContent = "A carregar…";
      loadProductPage(true);
    }
    if (event.target.matches(".product-main-image img")) openProductGallery();
  });
  var gallery = document.getElementById("productGalleryDialog");
  bindProductGalleryGesture(gallery, ".product-gallery-content");
  gallery.addEventListener("close", function() { document.getElementById("productGalleryContent").replaceChildren(); });
  gallery.addEventListener("keydown", function(event) {
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      stepProductGallery(event.key === "ArrowLeft" ? -1 : 1);
    }
  });
  window.addEventListener("pageshow", function(event) {
    if (event.persisted) {
      loadProductPageCartFromStorage();
      renderProductCartState();
      var field = document.getElementById("productDeliveryArea");
      if (field) {
        try {
          var area = sessionStorage.getItem(getProductCartStorageKey() + ":delivery");
          field.value = storefrontDeliveryZone(storefrontDeliveryZones(productStore?.storefront_preferences),area)?.name || "";
        } catch (error) {}
        updateProductDelivery(false);
      }
    }
  });
  document.addEventListener("keydown", function(event) {
    if (event.key === "Escape" && document.getElementById("productHeaderCart").getAttribute("aria-expanded") === "true") {
      closeProductCartPopup();
    }
  });
  loadProductPage();
});
