var productStore = null;
var productItem = null;
var productStoreProducts = [];
var productQuantity = 1;
var productSelectedVariation = "";
var productSizeRefresh = 0;
var productSelectedMediaIndex = 0;
var productPageCart = [];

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
  product = product || {};
  return Number(product.original_sale_price || product.regular_price || product.base_sale_price || product.sale_price || 0);
}

function isProductPromo(product) {
  var price = Number(product && product.sale_price) || 0;
  var regular = getProductRegularPrice(product);
  return !!(product && product.promo_active && price > 0 && regular > price);
}

function renderProductPriceBlock(product) {
  var price = Number(product && product.sale_price) || 0;
  if (!isProductPromo(product)) {
    return '<div class="product-price">' + productMoney(price) + '</div>';
  }
  var regular = getProductRegularPrice(product);
  var label = String(product.promo_label || "").trim();
  return '<div class="product-price-box">' +
    '<span class="product-promo-label">' + productEscape(label || "Promocao activa") + '</span>' +
    '<span class="product-old-price">' + productMoney(regular) + '</span>' +
    '<div class="product-price">' + productMoney(price) + '</div>' +
    '<span class="product-promo-save">Poupa ' + productMoney(regular - price) + '</span>' +
  '</div>';
}

function renderProductCardPrice(product) {
  var price = Number(product && product.sale_price) || 0;
  if (!isProductPromo(product)) {
    return '<div class="shop-product-price">' + productMoney(price) + '</div>';
  }
  var regular = getProductRegularPrice(product);
  return '<div class="shop-product-price-row">' +
    '<span class="shop-product-old-price">' + productMoney(regular) + '</span>' +
    '<div class="shop-product-price">' + productMoney(price) + '</div>' +
    '<span class="shop-product-save">' + productEscape(product.promo_label || ('Poupa ' + productMoney(regular - price))) + '</span>' +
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
    var part = Math.max(0, Math.round(parseInt(color.slice(start, start + 2), 16) * .62));
    return part.toString(16).padStart(2, "0");
  }).join("");
}

function productCatalogUrl() {
  var url = new URL("loja.html", window.location.href);
  var org = productParam("org");
  var slug = productParam("loja");
  if (org) url.searchParams.set("org", org);
  if (slug) url.searchParams.set("loja", slug);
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
    return {
      product_id: row.product_id || row.id || "",
      name: row.name || "",
      code: row.code || "",
      variation: row.variation || "",
      quantity: Number(row.quantity || row.qty) || 0,
      price: Number(row.price) || 0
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
        variation: item.variation,
        price: Number(item.price) || 0,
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
  document.querySelector('meta[name="theme-color"]').setAttribute("content", color);

  var name = document.getElementById("productStoreName");
  var image = document.getElementById("productStoreLogo");
  if (name) name.textContent = store.store_name || "Loja Azul";
  if (image) image.src = logo;
  document.title = productItem && productItem.name
    ? productItem.name + " | " + (store.store_name || "Loja")
    : (store.store_name || "Loja Azul");
}

function productPageUrl(productId) {
  var url = new URL("produto.html", window.location.href);
  var org = productParam("org");
  var slug = productParam("loja");
  if (org) url.searchParams.set("org", org);
  if (slug) url.searchParams.set("loja", slug);
  url.searchParams.set("produto", productId);
  return url.toString();
}

function getProductWhatsAppUrl() {
  if (!productItem || !productStore) return "";
  var phone = String(productStore.whatsapp_phone || "").replace(/\D/g, "").replace(/^00/, "");
  if (!/^[1-9][0-9]{7,14}$/.test(phone)) return "";

  var name = productItem.name || "Produto";
  var reference = productItem.code ? " (ref. " + productItem.code + ")" : "";
  var outOfStock = Number(productItem.stock_shop) <= 0;
  var message = ["Olá! Tenho interesse em " + name + reference + "."];
  if (productSelectedVariation) message.push("Tamanho/opção: " + productSelectedVariation + ".");
  if (productQuantity > 1 && !outOfStock) message.push("Quantidade: " + productQuantity + ".");
  if (outOfStock) message.push("Podem avisar quando voltar a estar disponível?");
  else if (!productSelectedVariation && storefrontVariations(productItem).length) {
    message.push("Podem confirmar os tamanhos/opções disponíveis e o valor da entrega para o meu bairro?");
  } else {
    message.push("Podem confirmar a disponibilidade e o valor da entrega para o meu bairro?");
  }
  message.push(productPageUrl(productItem.id));
  return "https://wa.me/" + phone + "?text=" + encodeURIComponent(message.join("\n"));
}

function updateProductWhatsAppLink() {
  var links = document.querySelectorAll("#productWhatsAppLink, #productWhatsAppHelp");
  if (!links.length) return;
  var url = getProductWhatsAppUrl();
  links.forEach(function(link) { link.href = url; });
}

function trackProductWhatsAppClick() {
  if (!productItem) return;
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

function getProductSizeButtonText() {
  return productSelectedVariation ? "Tamanho: " + productSelectedVariation : "Escolher tamanho";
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
  var rows = Array.isArray(item && item.online_media) ? item.online_media : [];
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

  if (!rows.length && item && item.photo) {
    rows.push({ url: String(item.photo || ""), type: "image", is_main: true, sort_order: 0 });
  }
  return rows;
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
  var size = compact ? "thumb" : (smallScreen ? "main" : "large");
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
  document.querySelectorAll(".product-media-thumb").forEach(function(button, position) {
    var active = position === productSelectedMediaIndex;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
}

function renderSimilarProducts() {
  var rows = getSimilarProducts();
  if (!rows.length) return "";

  return '<section class="similar-products-section">' +
    '<div class="similar-products-heading">' +
      '<div><span>Continua a descobrir</span><h2>Produtos similares</h2></div>' +
      '<a href="' + productEscape(productCatalogUrl()) + '">Ver todo o catalogo</a>' +
    '</div>' +
    '<div class="similar-products-grid">' +
      rows.map(function(item) {
        var id = productEscape(item.id);
        var name = productEscape(item.name || "Produto");
        var category = productEscape(item.category || "Produto");
        var stockStatus = getProductStockStatus(item);
        var isOut = stockStatus.className === "is-out";
        var image = renderSimilarProductMedia(item, name);

        return '<article class="shop-product-card' + (isOut ? ' is-out' : '') + '" tabindex="0" role="link" onclick="openSimilarProduct(\'' + id + '\')" onkeydown="if(event.target===this&&(event.key===\'Enter\'||event.key===\' \')){event.preventDefault();openSimilarProduct(\'' + id + '\')}">' +
          '<div class="shop-product-media-wrap">' +
            image +
            (isProductPromo(item) ? '<span class="shop-promo-badge">Promo</span>' : '') +
            '<span class="shop-stock-badge ' + stockStatus.className + '">' + productEscape(stockStatus.label) + '</span>' +
          '</div>' +
          '<div class="shop-product-info">' +
            '<strong title="' + name + '">' + name + '</strong>' +
            '<small title="' + category + '">' + category + '</small>' +
            '<span class="shop-product-stock-text">' + productEscape(stockStatus.text) + '</span>' +
            renderProductCardPrice(item) +
            (isOut ? '' : renderStorefrontCardVariations(storefrontVariations(item), productEscape)) +
          '</div>' +
          '<div class="shop-product-actions">' +
            '<button type="button" class="shop-view-btn" tabindex="-1">' + (isOut ? 'Ver produto esgotado' : 'Ver produto') + ' <span aria-hidden="true">&rarr;</span></button>' +
          '</div>' +
        '</article>';
      }).join("") +
    '</div>' +
  '</section>';
}

function renderProductDetail() {
  var container = document.getElementById("productDetail");
  if (!container || !productItem) return;

  var name = productEscape(productItem.name || "Produto");
  var category = productEscape(productItem.category || "Produto");
  var description = productEscape(productItem.description || "Produto disponivel para encomenda. Escolhe a opcao desejada e envia o pedido pelo WhatsApp.");
  var price = Number(productItem.sale_price) || 0;
  var stock = Number(productItem.stock_shop) || 0;
  var isOut = stock <= 0;
  var stockStatus = getProductStockStatus(productItem);
  var variations = storefrontVariations(productItem);
  var mediaRows = getProductMediaRows(productItem);
  if (productSelectedMediaIndex >= mediaRows.length) productSelectedMediaIndex = 0;
  var currentMedia = mediaRows[productSelectedMediaIndex] || null;

  if (!variations.includes(productSelectedVariation)) {
    productSelectedVariation = variations.length === 1 ? variations[0] : "";
  }
  var whatsappUrl = getProductWhatsAppUrl();
  document.body.classList.toggle("has-product-whatsapp", !!whatsappUrl);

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

  container.innerHTML =
    '<div class="product-layout">' +
      '<div class="product-media">' +
        '<div class="product-main-image">' + image + '</div>' +
        thumbs +
      '</div>' +
      '<div class="product-info-panel">' +
        '<span class="product-category">' + category + '</span>' +
        '<h1 class="product-title">' + name + '</h1>' +
        renderProductPriceBlock(productItem) +
        (whatsappUrl ? '<p class="product-cash-on-delivery">Pagamento na entrega</p>' : '') +
        (variationOptions ? '<fieldset id="tamanhos" class="product-fieldset product-variation-fieldset" aria-describedby="productSizeError">' +
          '<legend>Escolher tamanho / opção</legend><div class="product-variation-list">' + variationOptions + '</div>' +
          '<p class="product-size-error" id="productSizeError" role="alert"></p>' +
          (whatsappUrl && !isOut ? '<a class="product-size-help" id="productWhatsAppHelp" href="' + productEscape(whatsappUrl) +
            '" target="_blank" rel="noopener noreferrer" onclick="trackProductWhatsAppClick()">Perguntar pelo WhatsApp</a>' : '') +
          '</fieldset>' : '') +
        (whatsappUrl ? '<div class="product-whatsapp-dock' + (variationOptions ? ' has-sizes' : '') + '">' +
          (variationOptions ? '<button type="button" class="product-size-shortcut" id="productSizeShortcut" aria-controls="tamanhos" onclick="focusProductSizes()">' +
            productEscape(getProductSizeButtonText()) + '</button>' : '') +
          '<a class="product-whatsapp-button" id="productWhatsAppLink" href="' + productEscape(whatsappUrl) +
            '" target="_blank" rel="noopener noreferrer" onclick="orderProductOnWhatsApp(event)">' +
            (isOut ? 'Perguntar disponibilidade' : 'Pedir pelo WhatsApp') + '</a></div>' : '') +
        '<p class="product-description">' + description + '</p>' +
        '<div class="product-meta-line">' +
          (productItem.code ? '<span>Codigo: ' + productEscape(productItem.code) + '</span>' : '') +
          '<span class="' + stockStatus.className + '">' + productEscape(stockStatus.label) + ': ' + productEscape(stockStatus.text) + '</span>' +
        '</div>' +
        '<div class="product-order-panel">' +
          '<fieldset class="product-fieldset">' +
            '<legend>Quantidade</legend>' +
            '<div class="product-quantity">' +
              '<button type="button" onclick="changeProductQuantity(-1)" aria-label="Diminuir quantidade">-</button>' +
              '<strong id="productQuantity">' + productQuantity + '</strong>' +
              '<button type="button" onclick="changeProductQuantity(1)" aria-label="Aumentar quantidade">+</button>' +
            '</div>' +
          '</fieldset>' +
          '<div class="product-order-summary"><span>Total do pedido</span><strong id="productOrderTotal">' + productMoney(productQuantity * price) + '</strong></div>' +
          '<button type="button" class="product-cart-add-button" id="productCartAddButton" onclick="addProductToPageCart()"' + (isOut ? ' disabled' : '') + '>' +
            '<span aria-hidden="true">+</span>' +
            '<strong>' + (isOut ? 'Produto esgotado' : 'Adicionar ao carrinho') + '</strong>' +
          '</button>' +
          '<div class="product-cart-summary" id="productCartSummary" aria-live="polite"></div>' +
          '<div class="product-form-error" id="productFormError" role="alert"></div>' +
          '<button type="button" class="product-checkout-button" onclick="goToProductCheckout()">Continuar para o pedido</button>' +
        '</div>' +
      '</div>' +
    '</div>' +
    renderSimilarProducts();
  storefrontObserveImages(container);
  renderProductCartSummary();
}

function selectProductVariation(label) {
  productSelectedVariation = label || "";
  var sizeButton = document.getElementById("productSizeShortcut");
  if (sizeButton) sizeButton.textContent = getProductSizeButtonText();
  var sizeError = document.getElementById("productSizeError");
  if (sizeError) sizeError.textContent = "";
  updateProductWhatsAppLink();
  setProductFormError("");
}

function changeProductQuantity(delta) {
  if (!productItem) return;
  var next = Math.max(1, productQuantity + Number(delta || 0));
  if (productStore && productStore.show_stock) {
    var stock = Number(productItem.stock_shop) || 0;
    if (stock > 0) next = Math.min(stock, next);
  }
  productQuantity = next;
  var qty = document.getElementById("productQuantity");
  var total = document.getElementById("productOrderTotal");
  if (qty) qty.textContent = String(productQuantity);
  if (total) total.textContent = productMoney(productQuantity * (Number(productItem.sale_price) || 0));
  updateProductWhatsAppLink();
}

function getCurrentProductCartItem() {
  return {
    product_id: productItem.id,
    name: productItem.name || "Produto",
    code: productItem.code || "",
    variation: productSelectedVariation || "",
    quantity: productQuantity,
    price: Number(productItem.sale_price) || 0
  };
}

function validateProductChoiceForCart() {
  if (!productItem) return false;
  var variations = storefrontVariations(productItem);
  if (variations.length && !productSelectedVariation) {
    var sizeError = document.getElementById("productSizeError");
    if (sizeError) sizeError.textContent = "Escolha um tamanho para continuar.";
    focusProductSizes();
    return false;
  }
  return true;
}

function addProductToPageCart() {
  if (!validateProductChoiceForCart()) return;

  loadProductPageCartFromStorage();
  var item = getCurrentProductCartItem();
  var inCart = productPageCart.reduce(function(quantity, row) {
    return quantity + (String(row.product_id) === String(item.product_id) ? row.quantity : 0);
  }, 0);
  var stock = Math.max(Number(productItem.stock_shop) || 0, 0);
  if (inCart + item.quantity > stock) {
    setProductFormError("Stock disponível: " + stock + " unidade(s).");
    return;
  }
  var existing = productPageCart.find(function(cartItem) {
    return String(cartItem.product_id) === String(item.product_id)
      && String(cartItem.variation || "") === String(item.variation || "");
  });

  if (existing) {
    existing.quantity += item.quantity;
  } else {
    productPageCart.push(item);
  }

  productQuantity = 1;
  var qty = document.getElementById("productQuantity");
  var total = document.getElementById("productOrderTotal");
  if (qty) qty.textContent = "1";
  if (total) total.textContent = productMoney(Number(productItem.sale_price) || 0);
  setProductFormError("");
  saveProductPageCartToStorage();
  renderProductCartSummary(true);
  storefrontMeta.track("AddToCart", storefrontMeta.commerce([item], item.quantity * item.price));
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
  return String(item.product_id || "") + "::" + String(item.variation || "");
}

function ensureProductCartPopup() {
  var popup = document.getElementById("productCartPopup");
  if (popup) return popup;

  popup = document.createElement("aside");
  popup.id = "productCartPopup";
  popup.className = "product-cart-popup";
  popup.setAttribute("aria-live", "polite");
  document.body.appendChild(popup);
  return popup;
}

function openProductCartPopup() {
  loadProductPageCartFromStorage();
  renderProductCartPopup();
  var popup = ensureProductCartPopup();
  popup.hidden = false;
  popup.classList.remove("is-closing");
  requestAnimationFrame(function() {
    popup.classList.add("is-open");
  });
}

function closeProductCartPopup() {
  var popup = document.getElementById("productCartPopup");
  if (!popup) return;
  popup.classList.remove("is-open");
  popup.classList.add("is-closing");
  setTimeout(function() {
    popup.hidden = true;
    popup.classList.remove("is-closing");
  }, 220);
}

function goToProductCheckout() {
  loadProductPageCartFromStorage();
  if (!productPageCart.length) {
    addProductToPageCart();
    if (!productPageCart.length) return;
  }
  var url = new URL(productCartUrl());
  url.searchParams.set("checkout", "1");
  window.location.href = url.toString();
}

function changeProductCartItemQty(key, delta) {
  var item = productPageCart.find(function(row) {
    return productCartItemKey(row) === key;
  });
  if (!item) return;
  var product = productStoreProducts.find(function(row) { return row.id === item.product_id; });
  var quantity = productPageCart.reduce(function(total, row) {
    return total + (row.product_id === item.product_id ? row.quantity : 0);
  }, 0);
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
  renderProductCartSummary();
  renderProductCartPopup();
}

function removeProductCartItem(key) {
  productPageCart = productPageCart.filter(function(row) {
    return productCartItemKey(row) !== key;
  });
  saveProductPageCartToStorage();
  renderProductCartSummary();
  renderProductCartPopup();
}

function renderProductCartPopup() {
  var popup = ensureProductCartPopup();
  var qty = getProductPageCartQty();

  if (!qty) {
    popup.innerHTML =
      '<div class="product-cart-popup-head">' +
        '<div><span>Carrinho</span><strong>Sem produtos</strong></div>' +
        '<button type="button" class="product-cart-popup-close" onclick="closeProductCartPopup()" aria-label="Fechar">x</button>' +
      '</div>' +
      '<div class="product-cart-popup-empty">Adiciona um produto para continuar a compra.</div>';
    return;
  }

  var rows = productPageCart.map(function(item) {
    var key = productEscape(productCartItemKey(item));
    var meta = [item.code, item.variation].filter(Boolean).join(" | ");
    return '<div class="product-cart-popup-item">' +
      '<div class="product-cart-popup-main">' +
        '<strong title="' + productEscape(item.name) + '">' + productEscape(item.name) + '</strong>' +
        '<small>' + (meta ? productEscape(meta) + ' | ' : '') + productMoney(item.price) + '</small>' +
      '</div>' +
      '<div class="product-cart-popup-actions">' +
        '<button type="button" data-cart-key="' + key + '" onclick="changeProductCartItemQty(this.dataset.cartKey, -1)" aria-label="Diminuir">-</button>' +
        '<b>' + (Number(item.quantity) || 0) + '</b>' +
        '<button type="button" data-cart-key="' + key + '" onclick="changeProductCartItemQty(this.dataset.cartKey, 1)" aria-label="Aumentar">+</button>' +
      '</div>' +
      '<strong class="product-cart-popup-total">' + productMoney((Number(item.price) || 0) * (Number(item.quantity) || 0)) + '</strong>' +
      '<button type="button" class="product-cart-popup-remove" data-cart-key="' + key + '" onclick="removeProductCartItem(this.dataset.cartKey)" aria-label="Remover">x</button>' +
    '</div>';
  }).join("");

  popup.innerHTML =
    '<div class="product-cart-popup-head">' +
      '<div><span>Carrinho</span><strong>' + qty + (qty === 1 ? ' produto' : ' produtos') + '</strong></div>' +
      '<button type="button" class="product-cart-popup-close" onclick="closeProductCartPopup()" aria-label="Fechar">x</button>' +
    '</div>' +
    '<div class="product-cart-popup-list">' + rows + '</div>' +
    '<div class="product-form-error" id="productCartStockNotice" role="alert"></div>' +
    '<div class="product-cart-popup-footer">' +
      '<span>Total</span>' +
      '<strong>' + productMoney(getProductPageCartTotalOnly()) + '</strong>' +
    '</div>' +
    '<button type="button" class="product-cart-popup-checkout" onclick="goToProductCheckout()">Continuar pedido</button>';
}

function renderProductFloatingCartBubble(justAdded) {
  var bubble = document.getElementById("productFloatingCart");
  if (!bubble) {
    bubble = document.createElement("button");
    bubble.type = "button";
    bubble.id = "productFloatingCart";
    bubble.className = "product-floating-cart";
    bubble.onclick = openProductCartPopup;
    document.body.appendChild(bubble);
  }

  var qty = getProductPageCartQty();
  if (!qty) {
    bubble.hidden = true;
    bubble.classList.remove("just-added");
    return;
  }

  bubble.hidden = false;
  bubble.innerHTML =
    '<span class="product-floating-cart-icon" aria-hidden="true">+</span>' +
    '<span class="product-floating-cart-text">' +
      '<b>Ver carrinho</b>' +
      '<small>' + qty + (qty === 1 ? ' produto' : ' produtos') + ' | ' + productMoney(getProductPageCartTotalOnly()) + '</small>' +
    '</span>';
  bubble.classList.toggle("just-added", !!justAdded);
  renderProductCartPopup();
  if (justAdded) {
    setTimeout(function() {
      bubble.classList.remove("just-added");
    }, 800);
  }
}

function renderProductCartSummary(justAdded) {
  renderProductFloatingCartBubble(justAdded);
  var box = document.getElementById("productCartSummary");
  if (!box) return;
  if (!productPageCart.length) {
    box.innerHTML = '<span>O carrinho está vazio. Adicione um produto para continuar.</span>';
    box.classList.remove("has-item", "just-added");
    return;
  }

  var qty = productPageCart.reduce(function(sum, item) {
    return sum + (Number(item.quantity) || 0);
  }, 0);
  box.innerHTML =
    '<strong>' + qty + (qty === 1 ? ' produto no carrinho' : ' produtos no carrinho') + '</strong>' +
    '<button type="button" class="product-cart-summary-link" onclick="openProductCartPopup()">Ver carrinho: ' + productMoney(getProductPageCartTotalOnly()) + '</button>';
  box.classList.add("has-item");
  box.classList.toggle("just-added", !!justAdded);
  if (justAdded) {
    setTimeout(function() {
      box.classList.remove("just-added");
    }, 800);
  }
}

function setProductFormError(message) {
  var error = document.getElementById("productFormError");
  if (error) error.textContent = message || "";
}

async function loadProductPage() {
  var container = document.getElementById("productDetail");
  var productId = productParam("produto");
  var org = productParam("org");
  var slug = productParam("loja");

  if (!productId || (!org && !slug)) {
    if (container) container.innerHTML = '<div class="product-error">Link do produto invalido.</div>';
    return;
  }

  try {
    var data = readStorefrontCache(org, slug, productId);
    if (!data) {
      data = await window.azulStorefrontStart || await fetchStorefront(org, slug, productId);
      if (data.ok) writeStorefrontCache(org, slug, productId, data);
    }
    if (!data.ok) throw new Error(data.message || "Loja indisponível.");
    productStore = data.store || {};
    productStoreProducts = Array.isArray(data.products) ? data.products : [];
    productItem = productStoreProducts.find(function(item) {
      return String(item.id) === productId;
    });

    if (!productItem) throw new Error("Produto indisponivel nesta loja.");

    productSelectedMediaIndex = 0;
    loadProductPageCartFromStorage();
    applyProductBranding(productStore);
    renderProductDetail();
    storefrontMeta.activate(productStore, productItem);
    if (window.location.hash === "#tamanhos") focusProductSizes();
  } catch (e) {
    if (container) container.innerHTML = '<div class="product-error">' + productEscape(e.message || "Erro ao carregar produto.") + '</div>';
  }
}

window.addEventListener("storage", async function(event) {
  if (event.key !== "azul_online_store_updated" || !productStore || !productItem) return;
  try {
    var update = JSON.parse(event.newValue || "{}");
    if (update.product_id !== productItem.id || update.organization_id !== productStore.organization_id) return;
    var request = ++productSizeRefresh;
    var org = productParam("org");
    var slug = productParam("loja");
    var productId = productItem.id;
    var data = await fetchStorefront(org, slug, productId);
    if (!data.ok || request !== productSizeRefresh) return;
    var next = data.products.find(function(item) { return item.id === productId; });
    if (!next) return;
    writeStorefrontCache(org, slug, productId, data);
    if (JSON.stringify(storefrontVariations(next)) === JSON.stringify(storefrontVariations(productItem))) return;
    productItem.variation = next.variation;
    productItem.variations = next.variations;
    renderProductDetail();
  } catch (error) {}
});

document.addEventListener("DOMContentLoaded", function() {
  var backButton = document.getElementById("productBackButton");
  if (backButton) backButton.addEventListener("click", function() {
    window.location.href = productCatalogUrl();
  });
  loadProductPage();
});
