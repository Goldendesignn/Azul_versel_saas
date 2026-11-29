var storefrontMeta = (function() {
  var campaign = new URLSearchParams(location.search);
  var landingTime = Date.now();
  var pixelId = "";
  var organizationId = "";
  var preferenceKey = "";
  var allowed = false;
  var initialized = new Set();
  var pageViews = new Set();
  var productViews = new Set();
  var trackingLink;
  var notice;
  var pageProduct;

  function loadPixel() {
    if (typeof window.fbq === "function") return;
    var pixel = function() {
      if (pixel.callMethod) pixel.callMethod.apply(pixel, arguments);
      else pixel.queue.push(arguments);
    };
    pixel.push = pixel;
    pixel.queue = [];
    pixel.loaded = true;
    pixel.version = "2.0";
    window.fbq = pixel;
    window._fbq = pixel;
    var script = document.createElement("script");
    script.async = true;
    script.fetchPriority = "low";
    script.src = "https://connect.facebook.net/en_US/fbevents.js";
    document.head.appendChild(script);
  }

  function sessionId() {
    try {
      var key = preferenceKey + ":session";
      var existing = sessionStorage.getItem(key);
      if (existing) return existing;
      var id = crypto.randomUUID();
      sessionStorage.setItem(key, id);
      return id;
    } catch (error) {
      return null;
    }
  }

  function track(name, data, id, custom) {
    if (!allowed || !pixelId) return false;
    var directWhatsApp = custom && name === "WhatsAppClick" && data && data.entry_point === "product";
    var mirrored = directWhatsApp || (!custom && ["PageView", "ViewContent", "AddToCart"].includes(name));
    var visit = mirrored ? sessionId() : null;
    var eventId = id || (visit ? crypto.randomUUID() : null);
    try {
      window.fbq(custom ? "trackSingleCustom" : "trackSingle", pixelId, name, data || {},
        eventId ? { eventID: eventId } : undefined);
    } catch (error) {}

    if (visit) {
      var match = attribution() || {};
      var product = data && data.content_ids ? data.content_ids[0] : pageProduct && pageProduct.id;
      storefrontRpc("enqueue_meta_web_event", {
        p_org_id: organizationId,
        p_event_id: eventId,
        p_session_id: visit,
        p_event_name: name,
        p_consent: true,
        p_product_id: product || null,
        p_quantity: data && data.num_items ? data.num_items : null,
        p_value: data && typeof data.value === "number" ? data.value : null,
        p_fbc: match.fbc || null,
        p_fbp: match.fbp || null,
        p_on_product: location.pathname.endsWith("/produto.html")
      }, undefined, true).catch(function() {});
    }
    return true;
  }

  function commerce(items, amount) {
    return {
      content_type: "product",
      content_ids: items.map(function(item) { return String(item.id || item.product_id); }),
      contents: items.map(function(item) {
        return { id: String(item.id || item.product_id), quantity: Number(item.qty || item.quantity) || 1,
          item_price: Number(item.price || item.sale_price) || 0 };
      }),
      num_items: items.reduce(function(sum, item) { return sum + (Number(item.qty || item.quantity) || 1); }, 0),
      currency: "AOA",
      value: Number(amount) || 0
    };
  }

  function cookie(name) {
    var prefix = name + "=";
    var row = document.cookie.split(";").map(function(value) { return value.trim(); })
      .find(function(value) { return value.startsWith(prefix); });
    return row ? row.slice(prefix.length) : "";
  }

  function saveCampaign() {
    try {
      var previous = JSON.parse(sessionStorage.getItem(preferenceKey + ":campaign") || "{}");
      var click = campaign.get("fbclid");
      if (/^[A-Za-z0-9_-]{1,512}$/.test(click || "")) {
        previous = { fbc: "fb.1." + landingTime + "." + click };
      }
      ["campaign_id", "adset_id", "ad_id"].forEach(function(key) {
        var value = campaign.get(key);
        if (/^[0-9]{1,32}$/.test(value || "")) previous[key] = value;
      });
      if (click || Object.keys(previous).length) sessionStorage.setItem(preferenceKey + ":campaign", JSON.stringify(previous));
    } catch (error) {}
  }

  function attribution() {
    if (!allowed || !pixelId) return null;
    var context = {};
    try { context = JSON.parse(sessionStorage.getItem(preferenceKey + ":campaign") || "{}"); } catch (error) {}
    var fbc = context.fbc || "";
    var fbp = cookie("_fbp");
    return {
      consent: true,
      fbc: /^fb\.[0-9]+\.[0-9]{13}\.[A-Za-z0-9_-]{1,512}$/.test(fbc) ? fbc : null,
      fbp: /^fb\.[0-9]+\.[0-9]{13}\.[0-9]{1,32}$/.test(fbp) ? fbp : null,
      campaign_id: context.campaign_id || null, adset_id: context.adset_id || null,
      ad_id: context.ad_id || null
    };
  }

  function viewPage() {
    if (!allowed) return;
    loadPixel();
    window.fbq("consent", "grant");
    if (!initialized.has(pixelId)) {
      initialized.add(pixelId);
      window.fbq("init", pixelId);
    }
    if (!pageViews.has(pixelId)) {
      pageViews.add(pixelId);
      track("PageView");
    }
    if (pageProduct) {
      var key = pixelId + ":" + pageProduct.id;
      if (!productViews.has(key)) {
        productViews.add(key);
        track("ViewContent", commerce([pageProduct], pageProduct.sale_price));
      }
    }
  }

  function setChoice(value) {
    allowed = value === "yes";
    try { localStorage.setItem(preferenceKey, value); } catch (error) {}
    if (allowed) {
      saveCampaign();
      viewPage();
    } else {
      if (typeof window.fbq === "function") window.fbq("consent", "revoke");
      try {
        sessionStorage.removeItem(preferenceKey + ":campaign");
        sessionStorage.removeItem(preferenceKey + ":session");
      } catch (error) {}
    }
    notice.hidden = true;
  }

  function activate(store, product) {
    var id = String(store.facebook_pixel_id || "").trim();
    if (!/^[0-9]{5,32}$/.test(id) || !store.organization_id) {
      if (allowed) window.fbq("consent", "revoke");
      allowed = false;
      pixelId = "";
      if (notice) notice.hidden = trackingLink.hidden = true;
      return;
    }
    pageProduct = product || null;
    var key = "azul_meta_consent:" + store.organization_id + ":" + id;
    if (pixelId === id && preferenceKey === key) return;
    pixelId = id;
    organizationId = store.organization_id;
    preferenceKey = key;
    var choice;
    try { choice = localStorage.getItem(key); } catch (error) {}
    allowed = choice === "yes";
    if (!notice) {
      trackingLink = document.createElement("button");
      trackingLink.className = "storefront-meta-preferences";
      trackingLink.type = "button";
      trackingLink.textContent = "Preferências de publicidade";
      trackingLink.addEventListener("click", function() { notice.hidden = !notice.hidden; });
      notice = document.createElement("section");
      notice.className = "storefront-meta-notice";
      notice.setAttribute("aria-label", "Preferências de publicidade");
      var summary = document.createElement("p");
      summary.textContent = "Autoriza a medição de anúncios da Meta? Podemos partilhar ações de compra, identificadores de anúncio e uma versão protegida do telefone da encomenda.";
      notice.appendChild(summary);
      ["Recusar", "Aceitar"].forEach(function(label, index) {
        var button = document.createElement("button");
        button.type = "button";
        button.textContent = label;
        button.addEventListener("click", function() { setChoice(index ? "yes" : "no"); });
        notice.appendChild(button);
      });
      document.body.append(trackingLink, notice);
    }
    trackingLink.hidden = false;
    notice.hidden = choice === "yes" || choice === "no";
    if (allowed) {
      saveCampaign();
      viewPage();
    } else if (typeof window.fbq === "function") {
      window.fbq("consent", "revoke");
    }
  }

  return { activate: activate, track: track, commerce: commerce, attribution: attribution };
})();
