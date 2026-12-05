/* Shared presentation and URL handling for the public storefront and campaign preview. */
var storefrontPromotions = (function() {
  var uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
  var codePattern = /^[A-Z0-9_-]{3,24}$/;
  var colorPattern = /^#[a-f0-9]{6}$/i;
  var money = new Intl.NumberFormat("pt-PT", { maximumFractionDigits: 2 }).format;
  var clock = new Intl.DateTimeFormat("pt-PT", { timeZone: "Africa/Luanda", dateStyle: "medium", timeStyle: "short" });
  var escape = function(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function(char) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char];
    });
  };
  function id(value) { return uuid.test(value || "") ? value : ""; }
  function code(value) {
    var normalized = String(value || "").trim().toUpperCase();
    return codePattern.test(normalized) ? normalized : "";
  }
  function image(value) {
    try { return new URL(value).protocol === "https:" ? value : ""; } catch (error) { return ""; }
  }
  function matches(offer, product) {
    var rules = offer.rules;
    if (!rules || !product) return false;
    return (!rules.products.length && !rules.categories.length) ||
      rules.products.includes(String(product.id)) || rules.categories.includes((String(product.category || "").trim() || "Sem categoria").toLowerCase());
  }
  function currency(value) { return money(Number(value) || 0) + " Kz"; }
  function offerTerms(offer) {
    var r = offer.rules;
    if (offer.kind === "stock") return "Aviso de stock até " + r.threshold + " unidades";
    if (offer.kind === "shipping") return r.minimum > 0 ? "Entrega grátis a partir de " + currency(r.minimum) : "Entrega grátis nas zonas elegíveis";
    if (r.mode === "kit") return r.products.length + " artigos por " + currency(r.value);
    var amount = r.mode === "percent" ? money(r.value) + "%" : currency(r.value);
    return (offer.kind === "bundle" ? "A partir de " + r.quantity + " artigos · " : "") + amount + " de desconto no carrinho";
  }
  function expiration(offer) {
    var end = Date.parse(offer.ends_at);
    if (!Number.isFinite(end)) return "";
    var date = clock.format(new Date(end));
    return '<time datetime="' + escape(offer.ends_at) + '" data-offer-end="' + end + '" data-countdown-hours="' +
      (Number(offer.rules.countdown) || 0) + '">Até ' + escape(date) + ' (Angola)</time>';
  }
  function paintBanner(offer, action) {
    var rules = offer.rules;
    var color = colorPattern.test(rules.color) ? rules.color : "#183d32";
    var foreground = colorPattern.test(rules.foreground) ? rules.foreground : "#ffffff";
    var url = image(rules.image);
    return '<div class="storefront-offer-banner" style="--offer-color:' + color + ';--offer-ink:' + foreground + '">' +
      '<div class="storefront-offer-copy"><strong>' + escape(offer.name) + '</strong>' +
      (rules.description ? '<p>' + escape(rules.description) + '</p>' : '') +
      '<span>' + escape(offerTerms(offer)) + '</span>' + expiration(offer) + (action || "") + '</div>' +
      (url ? '<img src="' + escape(url) + '" alt="" decoding="async" loading="lazy" fetchpriority="low">' : '') + '</div>';
  }
  function productOffer(offers, product, placement) {
    return offers.find(function(row) {
      return ["sale","flash","bundle"].includes(row.kind) &&
        ["both",placement].includes(row.rules.placement) && matches(row, product);
    });
  }
  function paintProduct(offers, product) {
    var offer = productOffer(offers, product, "product");
    return offer ? '<div class="storefront-offer-product-line"><strong>' + escape(offer.name) + '</strong><span>' +
      escape(offerTerms(offer)) + '</span>' + expiration(offer) + '</div>' : "";
  }
  function stock(offers, product) {
    var quantity = Number(product.stock_shop);
    if (!(quantity > 0)) return "";
    var rule = offers.some(function(offer) {
      return offer.kind === "stock" && matches(offer,product) && quantity <= offer.rules.threshold;
    });
    return rule ? "Restam " + money(quantity) + (quantity === 1 ? " unidade" : " unidades") : "";
  }
  function passParams(url) {
    var query = new URLSearchParams(location.search);
    var offer = id(query.get("oferta"));
    var coupon = code(query.get("cupao"));
    if (offer) url.searchParams.set("oferta",offer);
    if (coupon) url.searchParams.set("cupao",coupon);
    ["utm_source","utm_medium","utm_campaign","campaign_id"].forEach(function(key) {
      var value = query.get(key);
      if (value && value.length <= 150) url.searchParams.set(key,value);
    });
    return url;
  }
  async function load(org) {
    if (!org) return { offers: [], offset: 0 };
    var started = Date.now();
    var data = await storefrontRpc("get_storefront_campaigns", { p_org_id:org }, AbortSignal.timeout(7500));
    var offset = Date.parse(data?.server_time) - (started + Date.now()) / 2;
    return { offers:Array.isArray(data?.offers) ? data.offers : [], offset:Number.isFinite(offset) ? offset : 0 };
  }
  function tick(root, offset) {
    var now = Date.now() + offset;
    root.querySelectorAll("time[data-offer-end]").forEach(function(el) {
      var seconds = Math.ceil((Number(el.dataset.offerEnd) - now) / 1000);
      var hours = Number(el.dataset.countdownHours);
      if (seconds <= 0) el.textContent = "Oferta terminada";
      else if (hours > 0 && seconds <= hours * 3600) {
        var rest = [Math.floor(seconds / 3600),Math.floor(seconds % 3600 / 60),seconds % 60];
        el.textContent = "Termina em " + rest.map(function(value) { return String(value).padStart(2,"0"); }).join(":");
      }
    });
  }
  return { id:id, code:code, image:image, matches:matches, escape:escape, currency:currency, passParams:passParams,
    load:load, paintBanner:paintBanner, paintProduct:paintProduct, stock:stock, offerTerms:offerTerms,
    productOffer:productOffer, tick:tick };
}());
