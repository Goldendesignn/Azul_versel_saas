/* Shared presentation and URL handling for the public storefront and campaign preview. */
var storefrontPromotions = (function() {
  var uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
  var codePattern = /^[A-Z0-9_-]{3,24}$/;
  var colorPattern = /^#[a-f0-9]{6}$/i;
  var maxCardBadges = 6;
  var money = new Intl.NumberFormat("pt-PT", { maximumFractionDigits: 2 }).format;
  var clock = new Intl.DateTimeFormat("pt-PT", { timeZone: "Africa/Luanda", dateStyle: "medium", timeStyle: "short" });
  var fonts = {
    shop:["Fonte da loja","var(--shop-font-family, system-ui, sans-serif)"],
    modern:["Sistema","system-ui, sans-serif"],
    classic:["Arial","Arial, sans-serif"],
    soft:["Trebuchet","Trebuchet MS, sans-serif"],
    tall:["Condensada","Impact, Arial Narrow, sans-serif"],
    editorial:["Georgia","Georgia, serif"],
    elegant:["Palatino","Palatino Linotype, Book Antiqua, serif"],
    book:["Times","Times New Roman, serif"],
    mono:["Monoespaçada","Courier New, monospace"]
  };
  var slots = {
    "header-announcement":"Faixa acima do cabeçalho",
    "shop-top":"Logo abaixo do cabeçalho",
    "shop-hero":"Entre o carrossel e os serviços",
    "shop-catalog":"Acima do catálogo",
    "shop-grid":"Antes da grelha de produtos",
    "shop-end":"Depois da grelha de produtos",
    "product-top":"Antes da galeria",
    "product-price":"Abaixo do preço",
    "product-buy":"Perto dos botões de compra",
    "product-end":"Antes dos produtos similares",
    "cart-top":"No carrinho"
  };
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
    if (typeof value !== "string" || value.length > 500) return "";
    try { return new URL(value).protocol === "https:" ? value : ""; } catch (error) { return ""; }
  }
  function matches(offer, product) {
    var rules = offer.rules;
    if (!rules || !product) return false;
    return (!rules.products.length && !rules.categories.length) ||
      rules.products.includes(String(product.id)) || rules.categories.includes((String(product.category || "").trim() || "Sem categoria").toLowerCase());
  }
  // Match the automatic merchandise discount for a single product in the cart.
  function lineOffer(offers, product, quantity) {
    var base = Number(product.sale_price) * quantity;
    if (!(Number(product.stock_shop) > 0 && Number.isFinite(base) && base > .01)) return;
    function cents(amount) {
      return Math.round((amount + Number.EPSILON * Math.max(1, amount)) * 100);
    }
    var best;
    var bestDiscount = 0;
    for (var offer of offers) {
      var r = offer.rules;
      if (!["sale","flash","bundle"].includes(offer.kind) || !r || !["percent","fixed"].includes(r.mode) ||
        !matches(offer,product) || Number(r.minimum) > base ||
        (offer.kind === "bundle" && quantity < Number(r.quantity))) continue;
      var value = Number(r.value);
      if (!(Number.isFinite(value) && value > 0)) continue;
      var discount = cents(r.mode === "percent" ? base * value / 100 : value);
      if (discount <= bestDiscount) continue;
      bestDiscount = discount;
      best = offer;
    }
    return best && { offer:best, price:Math.max(1,cents(base) - bestDiscount) / 100 };
  }
  function unitOffer(offers, product) { return lineOffer(offers,product,1); }
  function regularPrice(product, current) {
    return Math.max(Number(product.original_sale_price || product.regular_price || product.base_sale_price) || 0,current);
  }
  function currency(value) { return money(Number(value) || 0) + " Kz"; }
  function offerTerms(offer) {
    if (!offer) return "";
    var r = offer.rules;
    if (offer.kind === "stock") return "Aviso de stock até " + r.threshold + " unidades";
    if (offer.kind === "shipping") return r.minimum > 0 ? "Entrega grátis a partir de " + currency(r.minimum) : "Entrega grátis nas zonas elegíveis";
    var minimum = r.minimum > 0 ? " · Carrinho mínimo de " + currency(r.minimum) : "";
    if (r.mode === "kit") return r.products.length + " artigos do conjunto por " + currency(r.value) + minimum;
    var amount = r.mode === "percent" ? money(r.value) + "%" : currency(r.value);
    return (offer.kind === "bundle" ? "A partir de " + r.quantity + " artigos elegíveis · " : "") +
      amount + " de desconto no carrinho" + minimum;
  }

  function choice(value, choices, fallback) {
    return choices.includes(value) ? value : fallback;
  }
  function number(value, low, high, fallback) {
    return typeof value === "number" && Number.isFinite(value) ? Math.round(Math.min(high, Math.max(low,value))) : fallback;
  }
  function text(value, max) { return typeof value === "string" ? value.trim().slice(0,max) : ""; }
  function color(value, fallback) { return typeof value === "string" && colorPattern.test(value) ? value : fallback; }
  function typography(value, defaults) {
    value = value || {};
    return {
      font:choice(value.font,Object.keys(fonts),defaults[0]),
      size:number(value.size,12,110,defaults[1]),
      weight:choice(value.weight,[400,500,600,700,800,900],defaults[2])
    };
  }
  function cardBadgeSettings(value) {
    value = value || {};
    return {
      visibility:choice(value.visibility,["auto","show","hide"],"auto"),
      text:text(value.text,80),
      icon:value.icon === "none" || storefrontIcons.has(value.icon) ? value.icon : "auto",
      font:choice(value.font,Object.keys(fonts),"shop"),
      size:number(value.size,10,22,12),
      weight:choice(value.weight,[400,500,600,700,800,900],700),
      fill:choice(value.fill,["solid","linear","transparent"],"solid"),
      from:color(value.from,"#fff1cd"),
      to:color(value.to,"#ffd68a"),
      ink:color(value.ink,"#543207"),
      border:color(value.border,"#f3cb78"),
      angle:number(value.angle,0,360,115),
      x:number(value.x,0,100,0),
      y:number(value.y,0,100,100),
      radius:number(value.radius,0,32,7),
      borderWidth:number(value.borderWidth,0,4,1),
      padding:number(value.padding,2,16,8),
      shadow:value.shadow === true,
      motion:choice(value.motion,["none","fade","rise","pulse"],"none")
    };
  }
  function cardBadgeList(design) {
    var stored = Array.isArray(design.cardBadges) ? design.cardBadges : [design.cardBadge];
    return stored.slice(0,maxCardBadges).map(cardBadgeSettings);
  }
  function design(offer) {
    var rules = offer.rules || {};
    var value = rules.design || {};
    var legacy = !rules.design && !!rules.color;
    var placements = Array.isArray(value.slots) ? value.slots :
      (["shop","both"].includes(rules.placement) ? ["shop-catalog"] : [])
        .concat(["product","both"].includes(rules.placement) ? ["product-price"] : []);
    return {
      slots:Object.keys(slots).filter(function(key) { return placements.includes(key); }),
      priority:number(value.priority,0,100,0),
      headline:text(value.headline,90),
      badge:text(value.badge,30),
      badgeIcon:storefrontIcons.has(value.badgeIcon) ? value.badgeIcon : "none",
      cta:text(value.cta,34),
      ctaIcon:value.ctaIcon === "none" || storefrontIcons.has(value.ctaIcon) ? value.ctaIcon : "arrow-up-right",
      ctaStyle:choice(value.ctaStyle,["solid","outline","text","hidden"],"solid"),
      align:choice(value.align,["start","center","end"],"start"),
      layout:choice(value.layout,["left","right","top","bottom","background","free"],"right"),
      fit:choice(value.fit,["contain","cover"],"contain"),
      gradient:choice(value.gradient,["solid","linear","radial"],"linear"),
      from:color(value.from,legacy ? color(rules.color,"#183d32") : "#fff0dd"),
      to:color(value.to,legacy ? "#10192b" : "#f8acaa"),
      ink:color(value.ink,legacy ? color(rules.foreground,"#ffffff") : "#381e29"),
      accent:color(value.accent,legacy ? color(rules.foreground,"#ffffff") : "#9b234e"),
      buttonInk:color(value.buttonInk,legacy ? color(rules.color,"#183d32") : "#ffffff"),
      angle:number(value.angle,0,360,115),
      radius:number(value.radius,0,32,18),
      height:number(value.height,120,440,240),
      shade:number(value.shade,0,85,32),
      title:typography(value.title,["editorial",32,700]),
      amount:typography(value.amount,["modern",76,900]),
      copy:typography(value.copy,["shop",16,500]),
      secondImage:text(value.secondImage,500),
      media:[0,1].map(function(index) {
        var position = Array.isArray(value.media) && value.media[index] || {};
        return { x:number(position.x,0,100,index ? 4 : 96), y:number(position.y,0,100,54),
          size:number(position.size,12,72,index ? 24 : 34) };
      }),
      motion:choice(value.motion,["none","fade","rise","sheen"],"none"),
      timer:choice(value.timer,["date","window","always"],Number(rules.countdown) > 0 ? "window" : "date"),
      digits:choice(value.digits,["flip","slide","fade","none"],"flip"),
      announcement:{
        messages:(Array.isArray(value.announcement?.messages) ? value.announcement.messages : [])
          .map(function(message) { return text(message,160); }).filter(Boolean).slice(0,3),
        showOffer:value.announcement?.showOffer !== false,
        showEnd:value.announcement?.showEnd === true,
        mode:choice(value.announcement?.mode,["static","scroll","fade"],"static"),
        speed:choice(value.announcement?.speed,["slow","normal","fast"],"normal")
      },
      cardBadges:cardBadgeList(value)
    };
  }

  function expiration(offer, settings) {
    var end = Date.parse(offer.ends_at);
    if (!Number.isFinite(end)) return "";
    var date = "Até " + clock.format(new Date(end)) + " (Angola)";
    return '<time datetime="' + escape(offer.ends_at) + '" data-offer-end="' + end + '" data-countdown-hours="' +
      (Number(offer.rules.countdown) || 0) + '" data-timer-mode="' + settings.timer + '" data-digit-motion="' + settings.digits + '" class="storefront-offer-expiry">' +
      '<span data-offer-date>' + escape(date) + '</span>' +
      '<span class="storefront-offer-countdown" data-offer-countdown hidden aria-hidden="true"><span class="storefront-offer-countdown-label">Termina em</span>' +
      ["d","h","min","s"].map(function(unit) {
        return '<span class="storefront-offer-countdown-unit"' + (unit === "d" ? ' data-countdown-day hidden' : '') + '><b data-countdown-value>00</b><small>' + unit + '</small></span>';
      }).join("") + '</span></time>';
  }
  function bannerValue(offer) {
    if (offer.kind === "shipping") return ["Envio grátis",offer.rules.minimum > 0 ? "A partir de " + currency(offer.rules.minimum) : "Nos bairros elegíveis"];
    if (offer.kind === "stock") return ["",""];
    var r = offer.rules;
    if (!(Number(r.value) > 0)) return ["",""];
    if (r.mode === "kit") return [currency(r.value), r.products.length + " artigos em conjunto"];
    return [r.mode === "percent" ? money(r.value) + "%" : currency(r.value),
      offer.kind === "bundle" ? "de desconto a partir de " + r.quantity + " artigos" :
        "de desconto no carrinho" + (r.minimum > 0 ? " · mínimo de " + currency(r.minimum) : "")];
  }
  function paintBanner(offer, action, compact) {
    var rules = offer.rules;
    var d = design(offer);
    var values = bannerValue(offer);
    var keys = ["title","amount","copy"];
    var styles = ["--offer-from:" + d.from,"--offer-to:" + d.to,"--offer-ink:" + d.ink,
      "--offer-accent:" + d.accent,"--offer-button-ink:" + d.buttonInk,"--offer-angle:" + d.angle + "deg",
      "--offer-radius:" + d.radius + "px","--offer-height:" + d.height + "px","--offer-shade:" + d.shade + "%"];
    keys.forEach(function(key) {
      styles.push("--offer-" + key + "-font:" + fonts[d[key].font][1],
        "--offer-" + key + "-size:" + d[key].size,"--offer-" + key + "-weight:" + d[key].weight);
    });
    var images = [image(rules.image), image(d.secondImage)].map(function(url,index) {
      if (!url) return "";
      var p = d.media[index];
      return '<img class="storefront-offer-image" data-offer-image-index="' + index + '" src="' + escape(url) +
        '" alt="" decoding="async"' + (action?.preview ? '' : ' loading="lazy" fetchpriority="low"') +
        ' referrerpolicy="no-referrer" style="--media-x:' +
        p.x + '%;--media-y:' + p.y + '%;--media-size:' + p.size + '%">';
    }).join("");
    var cta = escape(d.cta || (offer.kind === "shipping" ? "Ver entrega" : "Ver ofertas")) + storefrontIcons.svg(d.ctaIcon);
    var button = "";
    if (d.ctaStyle !== "hidden" && action) {
      var attrs = ' class="storefront-offer-action"';
      if (action.href) button = '<a' + attrs + ' href="' + escape(action.href) + '">' + cta + '</a>';
      else if (action.scroll) button = '<button type="button"' + attrs + ' data-offer-scroll="' + escape(action.scroll) + '">' + cta + '</button>';
      else if (action.preview) button = '<span' + attrs + '>' + cta + '</span>';
    }
    return '<div class="storefront-offer-frame' + (compact ? ' is-compact' : '') + '"><article class="storefront-offer-banner" style="' +
      styles.join(";") + '" data-offer-align="' + d.align + '" data-offer-layout="' + d.layout +
      '" data-offer-gradient="' + d.gradient + '" data-offer-fit="' + d.fit + '" data-offer-motion="' + d.motion +
      '" data-offer-cta="' + d.ctaStyle + '"><div class="storefront-offer-copy">' +
      (d.badge || d.badgeIcon !== "none" ? '<span class="storefront-offer-badge">' + storefrontIcons.svg(d.badgeIcon) + escape(d.badge) + '</span>' : '') +
      '<strong class="storefront-offer-title">' + escape(d.headline || offer.name) + '</strong>' +
      (values[0] ? '<div class="storefront-offer-value"><strong>' + escape(values[0]) + '</strong><span>' + escape(values[1]) + '</span></div>' : '') +
      (rules.description ? '<p>' + escape(rules.description) + '</p>' : '') +
      '<div class="storefront-offer-footer">' + expiration(offer,d) + button + '</div></div>' +
      (images ? '<div class="storefront-offer-media' + (image(rules.image) && image(d.secondImage) ? ' has-pair' : '') + '" aria-hidden="true">' + images + '</div>' : '') +
      '</article></div>';
  }
  function productOffer(offers, product, selectedId, includeHidden) {
    if (!(Number(product.stock_shop) > 0)) return;
    var featured;
    var priority = -1;
    for (var offer of offers) {
      if (!["sale","flash","bundle"].includes(offer.kind) || !matches(offer, product)) continue;
      if (offer.rules.mode === "kit" && !offer.rules.products.includes(String(product.id))) continue;
      if (offer.id === selectedId) return offer;
      var banner = design(offer);
      if ((includeHidden || banner.slots.some(function(slot) { return slot !== "header-announcement"; }) ||
        banner.cardBadges.some(function(badge) { return badge.visibility === "show"; })) &&
        banner.priority > priority) {
        featured = offer;
        priority = banner.priority;
      }
    }
    return featured;
  }
  function paintCardBadge(offer,badge) {
    var label = badge.text || offer.name;
    var icon = badge.icon === "auto" ? (offer.kind === "flash" ? "zap" : "tag") : badge.icon;
    var styles = [
      "--card-badge-x:" + badge.x, "--card-badge-y:" + badge.y,
      "--card-badge-from:" + badge.from, "--card-badge-to:" + badge.to,
      "--card-badge-ink:" + badge.ink, "--card-badge-border:" + badge.border,
      "--card-badge-angle:" + badge.angle + "deg", "--card-badge-radius:" + badge.radius + "px",
      "--card-badge-border-width:" + badge.borderWidth + "px", "--card-badge-pad:" + badge.padding + "px",
      "--card-badge-font:" + fonts[badge.font][1], "--card-badge-size:" + badge.size + "px",
      "--card-badge-weight:" + badge.weight
    ];
    return '<span class="storefront-campaign-card-badge' + (badge.shadow ? ' has-shadow' : '') +
      '" data-card-badge-fill="' + badge.fill + '" data-card-badge-motion="' + badge.motion +
      '" style="' + styles.join(";") + '" title="' + escape(label + " · " + offerTerms(offer)) + '">' +
      storefrontIcons.svg(icon) + '<span>' + escape(label) + '</span></span>';
  }
  function cardBadges(offer, linked) {
    if (!offer) return "";
    var d = design(offer);
    var automatic = linked || d.slots.some(function(slot) { return slot !== "header-announcement"; });
    return d.cardBadges.filter(function(badge) {
      return badge.visibility === "show" || (badge.visibility === "auto" && automatic);
    }).map(function(badge) { return paintCardBadge(offer,badge); }).join("");
  }
  function offersAt(offers, slot, product) {
    return offers.filter(function(offer) {
      return ["sale","flash","bundle","shipping"].includes(offer.kind) &&
        (!product || (offer.kind !== "shipping" && matches(offer,product))) && design(offer).slots.includes(slot);
    }).sort(function(a,b) { return design(b).priority - design(a).priority; });
  }
  function shippingAvailable(offer,zones) {
    return zones.some(function(zone) {
      return zone.fee > 0 && (!offer.rules.zones.length || offer.rules.zones.includes(zone.name.toLowerCase()));
    });
  }
  function announcementOffer(offers,selected,product,zones) {
    var candidates = offersAt(offers,"header-announcement").filter(function(offer) {
      return offer.kind === "shipping" ? shippingAvailable(offer,zones) :
        !product || (Number(product.stock_shop) > 0 && matches(offer,product));
    });
    return candidates.find(function(offer) { return offer.id === selected; }) || candidates[0];
  }
  function renderAnnouncement(root,offer,action) {
    if (!offer) {
      storefrontAnnouncement.render(root);
      return;
    }
    var d = design(offer);
    var a = d.announcement;
    var summary = a.showOffer ? [d.headline || offer.name, offerTerms(offer)] : [];
    var end = Date.parse(offer.ends_at);
    if (a.showEnd && Number.isFinite(end)) summary.push("Até " + clock.format(new Date(end)));
    var messages = [summary.filter(Boolean).join(" · ")].concat(a.messages).filter(Boolean);
    if (a.mode === "static") messages = [messages.slice(0,summary.length ? 2 : 1).join(" · ")];
    storefrontAnnouncement.render(root,{
      enabled:true, messages:messages, mode:a.mode, speed:a.speed,
      background:d.from, foreground:d.ink,
      icon:d.badgeIcon !== "none" ? d.badgeIcon : offer.kind === "shipping" ? "truck" : offer.kind === "flash" ? "zap" : "tag"
    },d.ctaStyle !== "hidden" && action ? Object.assign({
      label:d.cta || (offer.kind === "shipping" ? "Ver tarifas" : "Ver ofertas"),
      id:offer.id
    },action) : null);
  }
  function stock(offers, product) {
    var quantity = Number(product.stock_shop);
    if (!(quantity > 0)) return "";
    var rule = offers.some(function(offer) {
      return offer.kind === "stock" && matches(offer,product) && quantity <= offer.rules.threshold;
    });
    return rule ? "Restam " + money(quantity) + (quantity === 1 ? " unidade" : " unidades") : "";
  }
  function passParams(url, sharedLink) {
    var query = new URLSearchParams(location.search);
    var offer = id(query.get("oferta"));
    var coupon = code(query.get("cupao"));
    if (offer) url.searchParams.set("oferta",offer);
    if (coupon) url.searchParams.set("cupao",coupon);
    if (sharedLink || url.origin !== location.origin) return url;
    ["utm_source","utm_medium","utm_campaign"].forEach(function(key) {
      var value = query.get(key);
      if (value && value.length <= 150) url.searchParams.set(key,value);
    });
    ["campaign_id","adset_id","ad_id"].forEach(function(key) {
      var value = query.get(key);
      if (/^[0-9]{1,32}$/.test(value || "")) url.searchParams.set(key,value);
    });
    var click = query.get("fbclid");
    if (/^[A-Za-z0-9_-]{1,512}$/.test(click || "")) url.searchParams.set("fbclid",click);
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
    var now = Date.now() + (offset || 0);
    root.querySelectorAll("time[data-offer-end]").forEach(function(el) {
      var seconds = Math.ceil((Number(el.dataset.offerEnd) - now) / 1000);
      var hours = Number(el.dataset.countdownHours);
      var date = el.querySelector("[data-offer-date]");
      var timer = el.querySelector("[data-offer-countdown]");
      var show = seconds > 0 && (el.dataset.timerMode === "always" || (el.dataset.timerMode === "window" && hours > 0 && seconds <= hours * 3600));
      date.hidden = show;
      timer.hidden = !show;
      if (!show) {
        if (seconds <= 0) date.textContent = "Oferta terminada";
        el.removeAttribute("aria-label");
        return;
      }
      var days = Math.floor(seconds / 86400);
      var rest = [days,Math.floor(seconds % 86400 / 3600),Math.floor(seconds % 3600 / 60),seconds % 60];
      var minute = Math.floor(seconds/60);
      if (el.dataset.lastSpoken !== String(minute)) {
        el.dataset.lastSpoken = minute;
        el.setAttribute("aria-label", "Termina em " + days + " dias, " + rest[1] + " horas e " + rest[2] + " minutos. " + date.textContent);
      }
      timer.querySelector("[data-countdown-day]").hidden = !days;
      timer.querySelectorAll("[data-countdown-value]").forEach(function(box,index) {
        var value = String(rest[index]).padStart(2,"0");
        if (box.textContent === value) return;
        var digit = document.createElement("span");
        digit.textContent = value;
        box.replaceChildren(digit);
      });
    });
  }
  return { id:id, code:code, image:image, matches:matches, escape:escape, currency:currency, passParams:passParams,
    load:load, paintBanner:paintBanner, stock:stock, offerTerms:offerTerms, design:design, fonts:fonts, slots:slots,
    offersAt:offersAt, shippingAvailable:shippingAvailable, announcementOffer:announcementOffer, renderAnnouncement:renderAnnouncement,
    productOffer:productOffer, unitOffer:unitOffer, lineOffer:lineOffer, regularPrice:regularPrice,
    cardBadges:cardBadges, maxCardBadges:maxCardBadges, tick:tick };
}());

if (typeof module !== "undefined" && module.exports) {
  module.exports = { unitOffer:storefrontPromotions.unitOffer };
}
