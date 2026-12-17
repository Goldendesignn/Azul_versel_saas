(function() {
  "use strict";

  var types = {
    sale:"Campanha promocional", flash:"Venda flash", shipping:"Entrega grátis",
    coupon:"Cupão", bundle:"Desconto por quantidade ou conjunto", stock:"Aviso de stock baixo"
  };
  var esc = storefrontPromotions.escape;
  var state = { organization:"", rows:[], request:0, editing:null };
  var localDate = new Intl.DateTimeFormat("sv-SE", {
    timeZone:"Africa/Luanda", year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"
  });
  function get(id) { return document.getElementById("campaign-" + id); }
  function asLocal(value) { return value ? localDate.format(new Date(value)).replace(" ","T") : ""; }
  function selected(name) {
    return Array.from(get("editor").querySelectorAll("input[name=" + name + "]:checked"), function(field) { return field.value; });
  }
  function showStatus(message) { get("editor-status").textContent = message || ""; }
  function field(name, fallback) { return get(name).value || fallback; }

  function readForm() {
    var form = get("form");
    var kind = field("type", "sale");
    var mode = ["sale","flash","coupon","bundle"].includes(kind) ? field("mode","percent") : "fixed";
    var banner = onlineBannerStudio.read(kind);
    var shop = banner.slots.some(function(slot) { return slot === "header-announcement" || slot.startsWith("shop-"); });
    var product = banner.slots.some(function(slot) { return slot.startsWith("product-"); });
    return {
      id:state.editing,
      enabled:get("enabled").checked,
      kind:kind,
      name:field("name","").trim(),
      code:kind === "coupon" ? storefrontPromotions.code(field("code","")) : null,
      starts_at:form.elements.starts.value ? form.elements.starts.value + ":00+01:00" : null,
      ends_at:form.elements.ends.value ? form.elements.ends.value + ":00+01:00" : null,
      rules:{
        products:kind === "shipping" ? [] : selected("campaign_products"),
        categories:kind === "shipping" || mode === "kit" ? [] : selected("campaign_categories"),
        zones:kind === "shipping" ? selected("campaign_zones") : [],
        placement:shop ? (product ? "both" : "shop") : (product ? "product" : "none"),
        description:field("description","").trim(), image:field("image","").trim(), color:banner.from,
        foreground:banner.ink, design:banner,
        mode:mode, value:["sale","flash","coupon","bundle"].includes(kind) ? Number(field("value",0)) : 0,
        minimum:kind === "stock" ? 0 : Number(field("minimum",0)), quantity:Number(field("quantity",2)),
        limit:kind === "coupon" ? Number(field("limit",0)) : 0,
        threshold:Number(field("threshold",3)), countdown:banner.timer === "window" ? Number(field("countdown",24)) : 0,
        stackable:["sale","flash","coupon","bundle"].includes(kind) && get("stackable").checked
      }
    };
  }

  function checkList(container, fieldName, choices, saved) {
    var entries = new Map(choices);
    saved.forEach(function(value) { if (!entries.has(value)) entries.set(value,value); });
    container.innerHTML = entries.size ? Array.from(entries).map(function(entry) {
      return '<label><input type="checkbox" name="' + fieldName + '" value="' + esc(entry[0]) + '"' +
        (saved.includes(entry[0]) ? " checked" : "") + '><span>' + esc(entry[1]) + '</span></label>';
    }).join("") : '<p class="online-finance-note">Nenhuma opção configurada na loja.</p>';
  }

  function configureFields() {
    var kind = get("type").value;
    get("mode").querySelector("option[value=kit]").hidden = kind !== "bundle";
    if (kind !== "bundle" && get("mode").value === "kit") get("mode").value = "percent";
    get("editor").querySelectorAll("[data-campaign-kinds]").forEach(function(group) {
      group.hidden = !group.dataset.campaignKinds.split(" ").includes(kind) ||
        (group.hasAttribute("data-campaign-not-kit") && get("mode").value === "kit");
    });
    get("form").elements.ends.required = kind === "flash";
    get("code").required = kind === "coupon";
    get("value").required = ["sale","flash","coupon","bundle"].includes(kind);
    var valueLabel = get("value-label");
    valueLabel.textContent = get("mode").value === "kit" ? "Preço do conjunto em Kz" :
      get("mode").value === "percent" ? "Desconto em %" : "Desconto em Kz";
    var promo = readForm();
    var publication = get("publication-help");
    var future = promo.starts_at && Date.parse(promo.starts_at) > Date.now();
    get("save").textContent = promo.enabled ? (future ? "Agendar campanha" : "Publicar campanha") : "Guardar rascunho";
    var expired = promo.ends_at && Date.parse(promo.ends_at) <= Date.now();
    publication.textContent = !promo.enabled ? "A campanha ficará invisível para os clientes até ser publicada." : expired
      ? "Escolha uma data de fim futura para publicar esta campanha." : future
      ? "A oferta ficará disponível automaticamente na data e hora de início indicadas."
      : "Ao publicar, a oferta fica disponível aos clientes que cumprirem as condições.";
    var deliveryHelp = get("shipping-help");
    var deliveryUnavailable = kind === "shipping" && !hasCampaignDeliveryFees(promo);
    deliveryHelp.hidden = !deliveryUnavailable;
    deliveryHelp.textContent = deliveryUnavailable ? "Configure uma tarifa de entrega para um bairro elegível em Configuração da loja para que esta oferta possa dar desconto." : "";
    promo.name = promo.name || types[promo.kind];
    onlineBannerStudio.paint(promo);
  }

  function openEditor(row, duplicate, publish) {
    if (state.organization !== getAzulOrganizationId()) return;
    var form = get("form");
    form.reset();
    get("product-filter").value = "";
    state.editing = duplicate ? null : row?.id || null;
    var r = row?.rules || {};
    var defaults = {
      type:row?.kind || "sale", name:row ? (duplicate ? (row.name.slice(0,72) + " (cópia)") : row.name) : "",
      code:duplicate ? "" : row?.code || "", mode:r.mode || "percent", value:r.value || "",
      minimum:r.minimum || 0, threshold:r.threshold || 3,
      quantity:r.quantity || 2, limit:r.limit || 0
    };
    Object.entries(defaults).forEach(function(entry) { get(entry[0]).value = entry[1]; });
    get("enabled").checked = !!publish || (!duplicate && !!row?.enabled);
    get("stackable").checked = !!r.stackable;
    form.elements.starts.value = asLocal(row?.starts_at);
    form.elements.ends.value = asLocal(row?.ends_at);
    onlineBannerStudio.load(row || { kind:"sale",rules:{ placement:"both",design:{timer:"always"} } });
    var published = new Set((onlineStoreSettings?.product_ids || []).map(String));
    var rows = (products || []).filter(function(product) { return published.has(String(product.id)); })
      .map(function(product) { return [product.id,getOnlineProductDisplay(product)]; });
    var categories = new Map();
    rows.forEach(function(entry) {
      var category = String(entry[1].category || "").trim();
      if (category) categories.set(category.toLowerCase(), category);
    });
    checkList(get("products"),"campaign_products",rows.map(function(entry) { return [entry[0],entry[1].name]; }), r.products || []);
    checkList(get("categories"),"campaign_categories",categories,r.categories || []);
    var zones = storefrontDeliveryZones(onlineStoreSettings?.storefront_preferences);
    checkList(get("zones"),"campaign_zones",zones.map(function(zone) { return [zone.name.toLowerCase(),zone.name]; }),r.zones || []);
    get("editor-title").textContent = publish ? "Publicar campanha" : state.editing ? "Editar campanha" : "Nova campanha";
    showStatus("");
    configureFields();
    get("editor").showModal();
    onlineBannerStudio.start();
  }

  function stateLabel(row) {
    if (row.ends_at && Date.parse(row.ends_at) <= Date.now()) return "Terminada";
    if (!row.enabled) return "Pausada";
    if (row.starts_at && Date.parse(row.starts_at) > Date.now()) return "Agendada";
    return "Ativa";
  }

  function hasCampaignDeliveryFees(row) {
    var zones = storefrontDeliveryZones(onlineStoreSettings?.storefront_preferences);
    return zones.some(function(zone) {
      return zone.fee > 0 && (!row.rules.zones.length || row.rules.zones.includes(zone.name.trim().toLowerCase()));
    });
  }

  function storefrontVisibility(row, status) {
    if (status === "Pausada" || status === "Terminada") return "Invisível na loja";
    if (status === "Agendada") return "Disponível a partir da data de início";
    if (onlineStoreSettings?.organization_id === state.organization && !onlineStoreSettings.active) return "Disponível quando a loja estiver ativa";
    if (row.kind === "shipping" && !storefrontPromotions.design(row).slots.length) return "Aparece no carrinho para bairros elegíveis";
    if (row.kind === "coupon") return "Aparece no carrinho ao aplicar o cupão";
    if (row.kind === "stock") return "Aparece quando os artigos atingem o limite de stock";
    var design = storefrontPromotions.design(row);
    var placements = design.slots.map(function(slot) { return storefrontPromotions.slots[slot]; });
    if (design.cardBadges.some(function(badge) { return badge.visibility === "show"; })) placements.push("Selos nos produtos");
    return placements.length ? "Visível em " + placements.join(" · ") : "Visível pelo link da campanha e no carrinho";
  }

  function renderList() {
    get("list").innerHTML = state.rows.map(function(row) {
      var status = stateLabel(row);
      var dates = row.starts_at || row.ends_at ? ' · ' + esc([asLocal(row.starts_at),asLocal(row.ends_at)].filter(Boolean).join(" – ").replaceAll("T"," ")) : "";
      var feeWarning = row.kind === "shipping" && onlineStoreSettings?.organization_id === state.organization && !hasCampaignDeliveryFees(row);
      return '<article class="online-campaign-row"><div><h3>' + esc(row.name) + '</h3><p>' +
        esc(types[row.kind]) + ' · <strong>' + esc(status) + '</strong>' + dates + '</p><p>' +
        esc(storefrontPromotions.offerTerms(row)) + (row.code ? ' · <strong>' + esc(row.code) + '</strong>' : '') + '</p>' +
        '<p class="online-campaign-visibility">' + esc(storefrontVisibility(row,status)) + '</p>' +
        (feeWarning ? '<p class="online-campaign-attention">Sem bairros elegíveis com tarifa de entrega.</p>' : '') + '</div>' +
        '<div class="online-campaign-actions" data-campaign-id="' + esc(row.id) + '">' +
        (status === "Pausada" ? '<button type="button" class="filter-btn" data-action="publish">Publicar</button>' : '') +
        '<button type="button" class="filter-btn ghost" data-action="edit">Editar</button>' +
        '<button type="button" class="filter-btn ghost" data-action="duplicate">Duplicar</button>' +
        (row.enabled ? '<button type="button" class="filter-btn ghost" data-action="pause">Pausar</button>' : '') +
        (row.enabled && status !== "Terminada" && ["sale","flash","coupon","bundle"].includes(row.kind)
          ? '<button type="button" class="filter-btn ghost" data-action="share">Copiar link</button>' : '') +
        '</div></article>';
    }).join("");
    get("message").textContent = state.rows.length ? "" : "Ainda não há campanhas.";
  }

  async function call(org, data) {
    var params = { p_org_id:org };
    if (data) params.p_campaign = data;
    var result = await supabaseClient.rpc("manage_storefront_campaign",params);
    if (result.error) throw result.error;
    return result.data;
  }

  async function load() {
    var request = ++state.request;
    var org = getAzulOrganizationId();
    if (!org) return;
    state.organization = org;
    state.rows = [];
    get("list").replaceChildren();
    get("new").disabled = true;
    get("message").textContent = "A carregar campanhas…";
    try {
      var rows = await call(org);
      if (request !== state.request || org !== getAzulOrganizationId()) return;
      state.rows = rows;
      renderList();
      get("new").disabled = false;
    } catch (error) {
      if (request !== state.request || org !== getAzulOrganizationId()) return;
      get("message").textContent = error.message || "Não foi possível carregar as campanhas.";
    }
  }

  function saved(row) {
    var index = state.rows.findIndex(function(item) { return item.id === row.id; });
    if (index === -1) state.rows.unshift(row);
    else state.rows[index] = row;
    renderList();
    try {
      localStorage.setItem("azul_online_store_updated", JSON.stringify({
        organization_id:state.organization, slug:onlineStoreSettings?.slug || "", campaigns_changed:true, at:Date.now()
      }));
    } catch (error) {}
  }

  async function submit(event) {
    event.preventDefault();
    var org = getAzulOrganizationId();
    if (org !== state.organization) return;
    var data = readForm();
    if (onlineBannerStudio.uploading()) { showStatus("Aguarde pelo carregamento da imagem."); return; }
    if (!data.name) { showStatus("Indique o nome da campanha."); return; }
    if (data.enabled && data.ends_at && Date.parse(data.ends_at) <= Date.now()) {
      showStatus("Escolha uma data de fim futura para publicar esta campanha.");
      return;
    }
    if (data.kind === "coupon" && !data.code) { showStatus("Indique um código válido de 3 a 24 caracteres."); return; }
    if (data.rules.mode === "kit" && data.rules.products.length < 2) {
      showStatus("Escolha pelo menos dois artigos do conjunto.");
      return;
    }
    if (data.rules.design.slots.includes("header-announcement")) {
      var announcement = data.rules.design.announcement;
      if (announcement.messages.length > 3 || announcement.messages.some(function(message) { return message.length > 160; })) {
        showStatus("Na faixa acima do cabeçalho, use até 3 mensagens de 160 caracteres.");
        return;
      }
      if (!announcement.showOffer && !(announcement.showEnd && data.ends_at) && !announcement.messages.length) {
        showStatus("Escreva uma mensagem para a faixa acima do cabeçalho ou ative os dados da campanha.");
        return;
      }
    }
    if ([data.rules.image,data.rules.design.secondImage].some(function(url) { return url && !storefrontPromotions.image(url); })) {
      showStatus("Use um endereço HTTPS para a imagem.");
      return;
    }
    var button = get("save");
    button.disabled = true;
    showStatus("A guardar…");
    try {
      var row = await call(org,data);
      if (org !== state.organization || org !== getAzulOrganizationId()) return;
      saved(row);
      get("editor").close();
      var status = stateLabel(row);
      toast(status === "Ativa" ? "Campanha publicada." : status === "Agendada" ? "Campanha agendada." : "Campanha guardada.", "success");
    } catch (error) {
      showStatus(error.code === "23503" ? "Guarde primeiro as configurações da loja." : (error.message || "Não foi possível guardar a campanha."));
    } finally {
      button.disabled = false;
    }
  }

  async function handleAction(event) {
    var button = event.target.closest("button[data-action]");
    var org = getAzulOrganizationId();
    if (!button || state.organization !== org) return;
    var row = state.rows.find(function(item) { return item.id === button.parentElement.dataset.campaignId; });
    if (!row) return;
    switch (button.dataset.action) {
      case "publish": openEditor(row,false,true); break;
      case "edit": openEditor(row,false); break;
      case "duplicate": openEditor(row,true); break;
      case "share":
        var url = new URL(getOnlineStorePublicUrl());
        if (row.kind === "coupon") url.searchParams.set("cupao",row.code);
        else { url.searchParams.set("oferta",row.id); url.hash = "ofertas"; }
        url.searchParams.set("utm_campaign",row.id);
        get("link").hidden = false;
        get("link").value = url.href;
        get("link").select();
        try { await navigator.clipboard.writeText(url.href); toast("Link copiado.","success"); } catch (error) {}
        break;
      case "pause":
        button.disabled = true;
        try {
          var updated = await call(org,{ id:row.id, pause:true });
          if (state.organization === org && getAzulOrganizationId() === org) saved(updated);
        } catch (error) {
          get("message").textContent = error.message || "Não foi possível pausar a campanha.";
        } finally { button.disabled = false; }
        break;
    }
  }

  async function report(org, from, to, request) {
    var root = document.getElementById("online-campaign-report");
    if (!root) return;
    try {
      var result = await supabaseClient.rpc("get_storefront_campaign_report",{ p_org_id:org,p_from:from,p_to:to });
      if (request !== onlineFinanceRequest || org !== getAzulOrganizationId() || !root.isConnected) return;
      if (result.error) throw result.error;
      root.querySelector("p").textContent = result.data.length ?
        "Encomendas criadas no período. Uma encomenda com vantagens acumuladas aparece nas campanhas aplicadas." :
        "Sem encomendas com oferta aplicada no período.";
      if (result.data.length) root.insertAdjacentHTML("beforeend", '<div class="online-finance-table"><table><thead><tr>' +
        '<th>Campanha</th><th>Pedidos</th><th>Entregues</th><th>Pagos</th><th>Desconto</th><th>Entrega oferecida</th><th>Recebido</th>' +
        '</tr></thead><tbody>' + result.data.map(function(row) {
          var values = [row.orders,row.delivered,row.paid].map(function(value) { return onlineFinanceNumber.format(value); })
            .concat([row.discount,row.delivery_discount,row.received].map(onlineFinanceMoney));
          return '<tr><th scope="row">' + esc(row.name) + '</th>' + values.map(function(value) { return '<td>' + esc(value) + '</td>'; }).join("") + '</tr>';
        }).join("") + '</tbody></table></div>');
    } catch (error) {
      if (request === onlineFinanceRequest && root.isConnected) root.querySelector("p").textContent = "Não foi possível carregar as campanhas do período.";
    }
  }

  function initialize() {
    onlineBannerStudio.setup(configureFields);
    get("new").addEventListener("click",function() { openEditor(); });
    get("form").addEventListener("submit",submit);
    get("form").addEventListener("input",configureFields);
    get("form").addEventListener("change",configureFields);
    get("list").addEventListener("click",handleAction);
    get("close").addEventListener("click",function() { get("editor").close(); });
    get("product-filter").addEventListener("input",function(event) {
      var query = event.target.value.trim().toLowerCase();
      get("products").querySelectorAll("label").forEach(function(label) {
        label.hidden = !label.textContent.toLowerCase().includes(query);
      });
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded",initialize);
  else initialize();
  window.onlineCampaigns = { load:load, report:report, refreshVisibility:function() {
    if (state.organization === getAzulOrganizationId() && state.rows.length) renderList();
  } };
}());
