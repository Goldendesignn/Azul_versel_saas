var storefrontAnalytics = (function() {
  var idleTime = 30 * 60 * 1000;
  var organization;
  var pageProduct;
  var mode = "no";
  var visit;
  var pending = [];
  var timer;
  var sentView = false;
  var entry;
  var incomingAd = new URLSearchParams(location.search).get("ad_id");

  function key() { return "azul_storefront_stats:" + organization; }

  function choice() {
    try { return localStorage.getItem(key()); } catch (error) { return null; }
  }

  function sourceFor(value) {
    var source = String(value || "").trim().toLowerCase();
    if (/^(fb|facebook)([_ -](ads?|paid|organic))?$/.test(source)) return "facebook";
    if (/^(ig|instagram)([_ -](ads?|paid|organic))?$/.test(source)) return "instagram";
    if (/^(wa|whatsapp)([_ -](ads?|paid|organic))?$/.test(source)) return "whatsapp";
    if (/^(google|bing|duckduckgo)([_ -](ads?|paid|organic))?$/.test(source)) return "search";
    if (source === "meta") return "meta";
    return source ? "other" : null;
  }

  function landingSource() {
    var query = new URLSearchParams(location.search);
    var tagged = sourceFor(query.get("utm_source"));
    if (document.referrer) {
      try {
        var referrer = new URL(document.referrer);
        if (referrer.origin === location.origin &&
            /^\/(loja|produto)\.html$/.test(referrer.pathname) &&
            referrer.searchParams.get("org") === query.get("org") &&
            referrer.searchParams.get("loja") === query.get("loja")) {
          return { source: tagged || "unknown", internal: true };
        }
        if (!tagged) {
          var host = referrer.hostname.toLowerCase();
          if (/(^|\.)facebook\.com$|^fb\.me$/.test(host)) return { source: "facebook", external: true };
          if (/(^|\.)instagram\.com$/.test(host)) return { source: "instagram", external: true };
          if (/(^|\.)whatsapp\.com$|^wa\.me$/.test(host)) return { source: "whatsapp", external: true };
          if (/(^|\.)(google\.[a-z.]+|bing\.com|duckduckgo\.com)$/.test(host)) return { source: "search", external: true };
          return { source: query.has("fbclid") ? "meta" : "other", external: true };
        }
      } catch (error) {}
    }
    if (tagged) return { source: tagged, external: true };
    return { source: query.has("fbclid") ? "meta" : "direct", external: query.has("fbclid") };
  }

  function flush() {
    clearTimeout(timer);
    if (!pending.length || mode === "no") return;
    var events = pending.splice(0, 20);
    var args = {
      p_org_id: organization,
      p_source: visit?.source || entry.source,
      p_events: events
    };
    if (/^[0-9]{1,32}$/.test(incomingAd || "") && events.some(function(event) { return event.kind === "product_entry"; })) {
      args.p_ad_id = incomingAd;
    }
    storefrontRpc("record_storefront_basic_counters", args, undefined, true).catch(function() {});
    if (pending.length) timer = setTimeout(flush, 0);
  }

  function enqueue(kind, product) {
    pending.push({ kind: kind, product: product || null });
    if (pending.length >= 20) flush();
    else if (pending.length === 1) timer = setTimeout(flush, 1200);
  }

  function touchVisit() {
    var now = Date.now();
    var landing = entry || (entry = landingSource());
    var previous = visit;
    if (!previous) {
      try { previous = JSON.parse(sessionStorage.getItem(key()) || "null"); } catch (error) {}
    }
    var returning = previous && previous.id && previous.at > now - idleTime &&
      (visit || !landing.external || landing.source === previous.source);
    if (!returning) {
      flush();
      visit = { id: crypto.randomUUID(), source: landing.source === "unknown" ? "direct" : landing.source, at: now };
      storefrontRpc("record_storefront_analytics", {
        p_org_id: organization, p_visit_id: visit.id, p_source: visit.source, p_consent: true,
        p_events: [{ id: visit.id, kind: "visit", product: null }]
      }, undefined, true).catch(function() {});
    } else {
      visit = previous;
      visit.at = now;
    }
    try { sessionStorage.setItem(key(), JSON.stringify(visit)); } catch (error) {}
    return visit;
  }

  function track(kind, product, immediate) {
    if (mode === "no") return;
    prepareSource();
    enqueue(kind, product);
    if (immediate) flush();
  }

  function prepareSource() {
    entry = entry || landingSource();
    if (mode === "yes" && globalThis.crypto?.randomUUID) touchVisit();
  }

  function measurePage() {
    if (mode === "no" || sentView) return;
    sentView = true;
    prepareSource();
    enqueue("page_view");
    if (pageProduct) {
      enqueue("product_view", pageProduct);
      if (!entry.internal) enqueue("product_entry", pageProduct);
    }
  }

  function activate(org, product) {
    if (organization !== org) {
      flush();
      organization = org;
      mode = choice() || "basic";
      visit = null;
      sentView = false;
      entry = null;
    }
    pageProduct = product || null;
    measurePage();
  }

  function saveChoice(value) {
    if (!organization) return;
    try { localStorage.setItem(key(), value); } catch (error) {}
    updateMode(value);
  }

  function updateMode(value) {
    if (mode === value) return;
    if (mode === "basic" && value === "yes") flush();
    clearTimeout(timer);
    pending = [];
    mode = value;
    if (mode !== "yes") {
      visit = null;
      try { sessionStorage.removeItem(key()); } catch (error) {}
    } else if (sentView) {
      prepareSource();
    }
    measurePage();
  }

  function checkoutSource() {
    return mode === "yes" && globalThis.crypto?.randomUUID ? touchVisit().source : null;
  }

  document.addEventListener("visibilitychange", function() {
    if (document.visibilityState === "hidden") flush();
  });
  window.addEventListener("pagehide", flush);
  window.addEventListener("storage", function(event) {
    if (organization && event.key === key()) updateMode(event.newValue || "basic");
  });

  return { activate: activate, choice: function() { return mode; }, saveChoice: saveChoice,
    track: track, checkoutSource: checkoutSource };
})();
