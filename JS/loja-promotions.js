var shopPromotions = [];
var shopPromotionsOrg = "";
var shopPromotionsOffset = 0;
var shopPromotionsTimer;
var shopOfferPageRequest = 0;
var shopPromoQuote = null;
var shopPromoQuoteKey = "";
var shopPromoQuoteTimer;
var shopPromoQuoteRequest = 0;
var shopPromoQuoteController;
var shopPromoQuotePromise;

function shopOfferId() {
  return storefrontPromotions.id(shopParam("oferta"));
}

function shopPromoCode() {
  return storefrontPromotions.code(document.getElementById("shopPromoCode").value);
}

function shopPromoNeeded() {
  return shopCart.length > 0 && !!shopStore?.organization_id &&
    (shopPromoCode() || shopPromotions.some(function(offer) { return offer.kind !== "stock"; }));
}

function shopPromoInputs() {
  return {
    p_org_id: shopStore.organization_id,
    p_items: makeShopCheckoutItems(),
    p_area: getShopDeliveryQuote().area,
    p_code: shopPromoCode() || null,
    p_campaign: shopOfferId() || null
  };
}

function currentShopPromoQuote() {
  if (!shopStore || !shopCart.length) return null;
  return shopPromoQuoteKey === JSON.stringify(shopPromoInputs()) ? shopPromoQuote : null;
}

function shopCheckoutOffer() {
  var quote = currentShopPromoQuote();
  return { id:shopOfferId() || null, code:shopPromoCode() || null, awards:quote?.awards || [] };
}

function applyShopPromoQuote(quote) {
  shopPromoQuote = quote;
  shopPromoQuoteKey = JSON.stringify(shopPromoInputs());
  updateShopDeliveryTotals();
}

function queueShopPromoQuote(immediate, force) {
  if (!shopPromoNeeded() || (!immediate && !document.getElementById("shopCart").open)) return Promise.resolve(null);
  var args = shopPromoInputs();
  var key = JSON.stringify(args);
  if (!force && shopPromoQuoteKey === key && shopPromoQuote) return Promise.resolve(shopPromoQuote);
  if (!force && shopPromoQuotePromise?.key === key) return shopPromoQuotePromise.task;
  clearTimeout(shopPromoQuoteTimer);
  if (shopPromoQuoteController) shopPromoQuoteController.abort();
  var request = ++shopPromoQuoteRequest;
  var run = async function() {
    var controller = new AbortController();
    shopPromoQuoteController = controller;
    var timeout = setTimeout(function() { controller.abort(); }, 6500);
    try {
      var quote = await storefrontRpc("quote_storefront_campaigns", args, controller.signal);
      if (request === shopPromoQuoteRequest && shopStore && key === JSON.stringify(shopPromoInputs())) {
        applyShopPromoQuote(quote);
      }
      return quote;
    } catch (error) {
      return null;
    } finally {
      clearTimeout(timeout);
      if (request === shopPromoQuoteRequest) {
        shopPromoQuotePromise = null;
        shopPromoQuoteController = null;
      }
    }
  };
  if (immediate) {
    var task = run();
    shopPromoQuotePromise = { key:key, task:task };
    return task;
  }
  shopPromoQuoteTimer = setTimeout(function() { queueShopPromoQuote(true, force); }, 220);
  return Promise.resolve(null);
}

function renderShopPromoFeedback(quote, delivery, subtotal) {
  var amount = Number(quote?.discount) || 0;
  var line = document.getElementById("shopPromoDiscount");
  line.hidden = !amount;
  document.getElementById("shopPromoDiscountAmount").textContent = "−" + shopMoney(amount);
  var code = shopPromoCode();
  var field = document.getElementById("shopPromoCode");
  var message = document.getElementById("shopPromoCodeStatus");
  message.textContent = code ? (quote?.coupon_applied ? "Cupão aplicado." : quote
    ? "O cupão não se aplica a este carrinho." : "A verificar cupão…")
    : (field.value.trim() ? "Use 3 a 24 letras, números, hífens ou underscores." : "");
  var free = document.getElementById("shopFreeDeliveryHint");
  var shipping = shopPromotions.filter(function(offer) {
    return offer.kind === "shipping" && (!offer.rules.zones.length ||
      offer.rules.zones.includes(delivery.area.trim().toLowerCase()));
  }).sort(function(a,b) { return a.rules.minimum-b.rules.minimum; })[0];
  var saved = Number(quote?.delivery_discount) || 0;
  var remaining = quote?.remaining;
  if (remaining == null && shipping) remaining = Math.max(shipping.rules.minimum-subtotal+amount,0);
  free.hidden = !(shipping || saved);
  free.textContent = saved ? "Entrega grátis aplicada · Poupa " + shopMoney(saved) :
    delivery.fee == null ? (shipping ? storefrontPromotions.offerTerms(shipping) + ". Indique o bairro para verificar." : "") :
    remaining > 0 ? "Faltam " + shopMoney(remaining) + " para entrega grátis." :
    delivery.fee === 0 ? "Entrega grátis." : "A verificar a entrega grátis…";
}

function renderShopPromotionBanner() {
  var root = document.getElementById("shopCampaignBanner");
  var selected = shopOfferId();
  var visible = shopPromotions.filter(function(offer) {
    return ["sale","flash","bundle"].includes(offer.kind) &&
      (offer.id === selected || ["shop","both"].includes(offer.rules.placement));
  });
  var offer = visible.find(function(row) { return row.id === selected; }) || visible[0];
  root.hidden = !offer;
  if (!offer) { root.replaceChildren(); return; }
  var link = function(row) {
    var url = new URL(location.href);
    url.searchParams.set("oferta",row.id);
    url.searchParams.delete("voltar");
    url.searchParams.delete("cart");
    url.searchParams.delete("checkout");
    url.hash = "ofertas";
    return storefrontPromotions.escape(url.href);
  };
  root.innerHTML = storefrontPromotions.paintBanner(offer, '<a class="storefront-offer-action" href="' + link(offer) +
    '">Ver ofertas <span aria-hidden="true">→</span></a>') +
    (visible.length > 1 ? '<nav class="storefront-campaign-links" aria-label="Outras campanhas">' +
      visible.filter(function(row) { return row.id !== offer.id; }).map(function(row) {
        return '<a href="' + link(row) + '">' + storefrontPromotions.escape(row.name) + '</a>';
      }).join("") + '</nav>' : "");
  storefrontPromotions.tick(root, shopPromotionsOffset);
}

async function loadShopOfferProducts(offset) {
  var root = document.getElementById("shopOfferProducts");
  var grid = document.getElementById("shopOfferGrid");
  var more = document.getElementById("shopOfferMore");
  var offer = shopPromotions.find(function(row) { return row.id === shopOfferId(); });
  root.hidden = !offer;
  if (!offer || !shopStore) return;
  var request = ++shopOfferPageRequest;
  var status = document.getElementById("shopOfferStatus");
  document.getElementById("shopOfferTitle").textContent = offer.name;
  if (!offset) grid.replaceChildren();
  status.textContent = "A carregar ofertas…";
  more.hidden = true;
  try {
    var data = await storefrontRpc("get_storefront_campaign_products", {
      p_org_id:shopStore.organization_id, p_campaign:offer.id, p_offset:offset
    }, AbortSignal.timeout(10000));
    if (request !== shopOfferPageRequest) return;
    if (!data.ok) throw new Error("Oferta indisponível");
    var items = data.products.slice(0,24);
    items.forEach(function(product) { shopKnownProducts.set(String(product.id),product); });
    grid.insertAdjacentHTML("beforeend", items.map(function(product) {
      return renderShopProductCard(product,10);
    }).join(""));
    storefrontObserveImages(grid);
    status.textContent = !items.length && !offset ? "Nenhum artigo disponível nesta campanha." : "";
    more.hidden = data.products.length <= 24;
    more.onclick = function() { loadShopOfferProducts(offset + 24); };
    if (!offset && location.hash === "#ofertas") root.scrollIntoView();
  } catch (error) {
    if (request !== shopOfferPageRequest) return;
    status.textContent = "Não foi possível carregar as ofertas.";
    more.hidden = false;
    more.onclick = function() { loadShopOfferProducts(offset); };
  }
}

function refreshShopPromotionsView() {
  renderShopPromotionBanner();
  renderShopProducts();
  loadShopOfferProducts(0);
  updateShopDeliveryTotals();
  queueShopPromoQuote(false,true);
}

async function ensureShopPromotions(force) {
  var org = shopStore?.organization_id;
  if (!org || (!force && shopPromotionsOrg === org)) return;
  shopPromotionsOrg = org;
  try {
    var data = await storefrontPromotions.load(org);
    if (shopStore?.organization_id !== org) return;
    shopPromotions = data.offers;
    shopPromotionsOffset = data.offset;
    if (shopPromotions.length || force || shopOfferId()) refreshShopPromotionsView();
    clearInterval(shopPromotionsTimer);
    if (shopPromotions.some(function(offer) { return offer.ends_at; })) {
      shopPromotionsTimer = setInterval(function() {
        if (document.hidden) return;
        storefrontPromotions.tick(document.getElementById("shopCampaignBanner"),shopPromotionsOffset);
        var active = shopPromotions.filter(function(offer) {
          return !offer.ends_at || Date.parse(offer.ends_at) > Date.now()+shopPromotionsOffset;
        });
        if (active.length !== shopPromotions.length) {
          shopPromotions = active;
          shopPromoQuote = null;
          refreshShopPromotionsView();
          ensureShopPromotions(true);
        }
      },1000);
    }
  } catch (error) {
    if (shopPromotionsOrg === org) shopPromotionsOrg = "";
  }
}

document.addEventListener("DOMContentLoaded",function() {
  var field = document.getElementById("shopPromoCode");
  var urlCode = storefrontPromotions.code(shopParam("cupao"));
  var storageKey = getShopCartStorageKey()+":coupon";
  try { field.value = urlCode || storefrontPromotions.code(sessionStorage.getItem(storageKey)); } catch (error) { field.value = urlCode; }
  if (field.value) field.closest("details").open = true;
  field.addEventListener("input",function() {
    try { sessionStorage.setItem(storageKey, shopPromoCode()); } catch (error) {}
    updateShopDeliveryTotals();
    queueShopPromoQuote();
  });
});
