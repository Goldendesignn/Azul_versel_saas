var onlineSalesTools = (function() {
  var metaParameters = "utm_source={{site_source_name}}&utm_medium=paid_social&campaign_id={{campaign.id}}&adset_id={{adset.id}}&ad_id={{ad.id}}";
  var adRequest = 0;
  var manualOrder;
  var otherZone = "__other";

  function element(id) { return document.getElementById(id); }

  function productLink(id) {
    var url = new URL(getOnlineStorePublicUrl());
    url.pathname = new URL("produto.html", location.href).pathname;
    url.searchParams.set("produto", id);
    return url;
  }

  async function openAdLink(id) {
    if (!onlineStoreSettings?.active || !(onlineStoreSettings.product_ids || []).includes(id)) return;
    var dialog = element("online-ad-link-dialog");
    var request = ++adRequest;
    var organization = getAzulOrganizationId();
    var url = productLink(id);
    var status = element("online-ad-link-status");
    var preview = element("online-ad-preview-content");
    status.textContent = "";
    preview.textContent = "A verificar a ficha publicada…";
    element("online-ad-url").value = url.href;
    element("online-ad-parameters").value = metaParameters;
    element("online-ad-preview-link").href = url.href;
    if (!dialog.open) dialog.showModal();
    try {
      var endpoint = new URL("/api/storefront-data", url);
      endpoint.search = url.search;
      var response = await fetch(endpoint, { signal: AbortSignal.timeout(8000) });
      var catalogue = response.ok ? await response.json() : null;
      var product = catalogue?.products?.find(function(row) { return row.id === id; });
      if (request !== adRequest || !dialog.open || organization !== getAzulOrganizationId()) return;
      if (!catalogue?.ok || !product) {
        preview.textContent = "Ficha indisponível. Confirme a publicação antes de usar este link.";
        return;
      }
      renderPublishedPreview(preview, product);
    } catch {
      if (request === adRequest && dialog.open && organization === getAzulOrganizationId()) {
        preview.textContent = "Não foi possível verificar a ficha. Abra o link público para confirmar.";
      }
    }
  }

  function renderPublishedPreview(preview, product) {
    preview.replaceChildren();
    var media = storefrontProductMediaRows(product).find(function(item) { return item.type !== "video"; });
    var source = media?.url || product.photo;
    if (source) {
      var image = document.createElement("img");
      image.alt = product.name;
      image.src = source;
      preview.append(image);
    }
    var name = document.createElement("strong");
    name.textContent = product.name;
    var price = document.createElement("strong");
    price.textContent = onlineFinanceMoney(product.sale_price);
    var sizes = storefrontVariations(product);
    var stock = document.createElement("small");
    stock.textContent = Number(product.stock_shop) > 0 ? "Em stock" : "Sem stock";
    preview.append(name, price, stock);
    if (sizes.length) {
      var options = document.createElement("small");
      options.textContent = "Tamanhos ou opções · " + sizes.join(", ");
      preview.append(options);
    }
  }

  async function copyAdField(id) {
    var field = element(id);
    var status = element("online-ad-link-status");
    try {
      await navigator.clipboard.writeText(field.value);
      status.textContent = id === "online-ad-url" ? "Link copiado." : "Parâmetros copiados.";
    } catch {
      field.focus();
      field.select();
      status.textContent = "Texto selecionado. Use a opção Copiar.";
    }
  }

  function orderField(name) { return element("online-whatsapp-order-form").elements[name]; }
  function itemField(row, name) { return row.querySelector('[data-item="' + name + '"]'); }
  function orderRows() { return Array.from(element("online-whatsapp-items").children); }

  function setOrderZones(zones) {
    var field = orderField("zone");
    var selected = field.value;
    manualOrder.zones = zones;
    field.replaceChildren(new Option("Selecionar bairro", ""), ...zones.map(function(zone) {
      var fee = zone.fee == null ? "A confirmar" : onlineFinanceMoney(zone.fee);
      return new Option(zone.name + " · " + fee, zone.name);
    }), new Option("Outro bairro", otherZone));
    if (Array.from(field.options).some(function(option) { return option.value === selected; })) field.value = selected;
  }

  function addOrderRow() {
    var container = element("online-whatsapp-items");
    if (container.children.length >= 100) return;
    var row = element("online-whatsapp-item-template").content.firstElementChild.cloneNode(true);
    itemField(row, "product").append(new Option("Selecionar produto", ""), ...manualOrder.products.map(function(product) {
      var display = getOnlineProductDisplay(product);
      return new Option(display.name + (product.code ? " · " + product.code : ""), product.id);
    }));
    container.append(row);
    setOrderVariations(row);
    updateOrderTotal();
    return row;
  }

  function setOrderVariations(row) {
    var product = getOnlineProductBase(itemField(row, "product").value);
    var options = product ? getOnlineProductSizes(product) : [];
    var field = itemField(row, "variation");
    field.replaceChildren(new Option(options.length ? "Selecionar opção" : "Sem opções", ""),
      ...options.map(function(option) { return new Option(option, option); }));
    field.disabled = !options.length;
    field.required = !!options.length;
  }

  function selectedDelivery() {
    var area = orderField("zone").value;
    var zone = manualOrder.zones.find(function(row) { return row.name === area; });
    return {
      area: area === otherZone ? orderField("area").value.trim() : area,
      fee: zone?.fee ?? null,
      eta: zone?.eta || ""
    };
  }

  function readOrderItems() {
    return orderRows().map(function(row) {
      var id = itemField(row, "product").value;
      var product = getOnlineProductBase(id);
      if (!product) return null;
      return {
        product_id: id,
        variation: itemField(row, "variation").value,
        quantity: Number(itemField(row, "quantity").value),
        expected_price: manualOrder.prices.get(id) ?? getOnlineProductDisplay(product).price
      };
    });
  }

  function updateOrderTotal() {
    var other = orderField("zone").value === otherZone;
    element("online-whatsapp-other-zone").hidden = !other;
    orderField("area").required = other;
    var rows = orderRows();
    rows.forEach(function(row) { itemField(row, "remove").disabled = rows.length === 1; });
    element("online-whatsapp-add-item").disabled = rows.length >= 100;
    var subtotal = readOrderItems().reduce(function(sum, line) {
      return sum + (line ? line.expected_price * line.quantity : 0);
    }, 0);
    var delivery = selectedDelivery();
    element("online-whatsapp-total").textContent = delivery.fee == null ?
      "Artigos " + onlineFinanceMoney(subtotal) + " · Entrega a confirmar" :
      "Total a cobrar " + onlineFinanceMoney(subtotal + delivery.fee) + " · Entrega " + onlineFinanceMoney(delivery.fee);
  }

  async function openWhatsAppOrder() {
    var organization = getAzulOrganizationId();
    if (!organization || manualOrder?.saving) return;
    if (onlineStoreSettings?.organization_id !== organization) await loadOnlineStoreSettings();
    if (organization !== getAzulOrganizationId()) return;
    if (!onlineStoreSettings?.active || onlineStoreSettings.organization_id !== organization) {
      toast("Ative e guarde a loja online para registar encomendas.", "error");
      return;
    }
    var published = new Set(onlineStoreSettings.product_ids || []);
    var options = (products || []).filter(function(product) {
      return published.has(product.id) && Number(product.stockBoutique) > 0;
    });
    if (!options.length) {
      toast("Nenhum produto publicado tem stock disponível.", "error");
      return;
    }

    var form = element("online-whatsapp-order-form");
    form.reset();
    manualOrder = { organization:organization, products:options, prices:new Map(), saving:false };
    element("online-whatsapp-items").replaceChildren();
    element("online-whatsapp-order-status").textContent = "";
    element("online-whatsapp-track-link").hidden = true;
    element("online-whatsapp-submit").disabled = false;
    element("online-whatsapp-submit").hidden = false;
    setOrderZones(storefrontDeliveryZones(onlineStoreSettings.storefront_preferences));
    addOrderRow();
    if (!form.closest("dialog").open) form.closest("dialog").showModal();
    orderField("customer").focus();
  }

  async function submitWhatsAppOrder(event) {
    event.preventDefault();
    var draft = manualOrder;
    if (!draft || draft.saving || draft.saved || draft.organization !== getAzulOrganizationId()) return;
    var items = readOrderItems();
    var args = {
      p_org_id: draft.organization,
      p_customer_name: orderField("customer").value.trim(),
      p_customer_phone: orderField("phone").value.trim(),
      p_customer_address: orderField("address").value.trim(),
      p_items: items,
      p_delivery: selectedDelivery()
    };
    var status = element("online-whatsapp-order-status");
    if (!args.p_customer_name || !args.p_customer_address || !args.p_delivery.area ||
        !/^[+0-9 ().-]{8,32}$/.test(args.p_customer_phone) || !/^\d{8,15}$/.test(args.p_customer_phone.replace(/\D/g,"")) ||
        items.some(function(item) { return !item || !Number.isSafeInteger(item.quantity) || item.quantity < 1; })) {
      status.textContent = "Verifique os dados, o bairro e os artigos da encomenda.";
      return;
    }
    var signature = JSON.stringify(args);
    if (draft.attempt?.signature !== signature) {
      var trackingKey = Array.from(crypto.getRandomValues(new Uint8Array(32)),function(value) {
        return value.toString(16).padStart(2,"0");
      }).join("");
      draft.attempt = { signature:signature, requestId:crypto.randomUUID(), trackingKey:trackingKey };
    }
    args.p_tracking_key = draft.attempt.trackingKey;
    args.p_request_id = draft.attempt.requestId;

    var button = element("online-whatsapp-submit");
    var close = element("online-whatsapp-close");
    draft.saving = button.disabled = close.disabled = true;
    status.textContent = "A registar encomenda…";
    try {
      var result = await supabaseClient.rpc("create_online_whatsapp_order", args);
      if (draft !== manualOrder || draft.organization !== getAzulOrganizationId()) return;
      if (result.error) throw result.error;
      if (!result.data?.ok) {
        if (Array.isArray(result.data?.delivery_zones)) {
          setOrderZones(storefrontDeliveryZones({ delivery_zones:result.data.delivery_zones }));
        }
        var changes = result.data?.changes || [];
        changes.forEach(function(change) {
          if (change.reason === "price" && change.unit_price != null) draft.prices.set(change.product_id,Number(change.unit_price));
        });
        updateOrderTotal();
        var changedItems = changes.map(function(change) {
          var product = getOnlineProductBase(change.product_id);
          var reason = { price:"preço atualizado", stock:"stock insuficiente", variation:"opção indisponível", unavailable:"indisponível" }[change.reason];
          return (product?.name || "Produto") + " · " + (reason || "verifique o artigo");
        });
        status.textContent = result.data?.message || changedItems.join(" | ") || "Verifique os artigos e confirme novamente.";
        return;
      }
      draft.saved = true;
      var order = result.data.order;
      status.textContent = "Encomenda " + order.order_number + " registada.";
      button.hidden = true;
      if (order.tracking_available) {
        var link = element("online-whatsapp-track-link");
        link.href = new URL("acompanhar.html#" + draft.attempt.trackingKey, location.href).href;
        link.hidden = false;
      }
      loadOnlineOrders();
    } catch {
      if (draft === manualOrder) status.textContent = "Não foi possível confirmar. Tente guardar de novo para recuperar a mesma encomenda.";
    } finally {
      draft.saving = button.disabled = close.disabled = false;
    }
  }

  function renderOrderCosts(order) {
    var id = escapeDespesaHtml(order.id);
    function cost(value) { return escapeDespesaHtml(String(value ?? "")); }
    return '<details class="online-order-costs"><summary>Custos desta encomenda</summary>' +
      '<form class="online-sales-form-grid" data-order-id="' + id + '" onsubmit="onlineSalesTools.saveOrderCosts(event)">' +
      '<label>Custo real da entrega e retorno (Kz)<input class="form-input" name="delivery" type="number" min="0" max="999999999999.99" step="0.01" value="' + cost(order.actual_delivery_cost) + '"></label>' +
      '<label>Custo da embalagem (Kz)<input class="form-input" name="packaging" type="number" min="0" max="999999999999.99" step="0.01" value="' + cost(order.actual_packaging_cost) + '"></label>' +
      '<small class="online-sales-wide">Deixe vazio se o custo é desconhecido. Use 0 Kz quando não houve custo.</small>' +
      '<div class="online-sales-wide"><button type="submit" class="filter-btn">Guardar custos</button> <output role="status"></output></div></form></details>';
  }

  async function saveOrderCosts(event) {
    event.preventDefault();
    var form = event.currentTarget;
    var organization = getAzulOrganizationId();
    var order = onlineOrders.find(function(row) { return row.id === form.dataset.orderId && row.organization_id === organization; });
    var button = form.querySelector("button");
    var output = form.querySelector("output");
    if (!order || button.disabled || !form.reportValidity()) return;
    var costs = {
      actual_delivery_cost: form.elements.delivery.value === "" ? null : form.elements.delivery.valueAsNumber,
      actual_packaging_cost: form.elements.packaging.value === "" ? null : form.elements.packaging.valueAsNumber
    };
    button.disabled = true;
    output.textContent = "A guardar…";
    try {
      var result = await supabaseClient.from("online_orders").update(costs)
        .eq("organization_id",organization).eq("id",order.id).select("id,actual_delivery_cost,actual_packaging_cost").single();
      if (result.error || result.data?.id !== order.id) throw result.error || new Error("Encomenda indisponível.");
      if (organization !== getAzulOrganizationId()) return;
      Object.assign(order,result.data);
      output.textContent = "Custos guardados.";
    } catch {
      output.textContent = "Não foi possível guardar os custos. Tente novamente.";
    } finally {
      button.disabled = false;
    }
  }

  var form = element("online-whatsapp-order-form");
  form.addEventListener("submit", submitWhatsAppOrder);
  form.closest("dialog").addEventListener("cancel", function(event) { if (manualOrder?.saving) event.preventDefault(); });
  form.addEventListener("input", function(event) {
    if (event.target.dataset.item !== "product") updateOrderTotal();
  });
  form.addEventListener("change", function(event) {
    if (event.target.dataset.item === "product") setOrderVariations(event.target.closest(".online-whatsapp-item"));
    updateOrderTotal();
  });
  element("online-whatsapp-add-item").addEventListener("click", function() {
    var row = addOrderRow();
    if (row) itemField(row,"product").focus();
  });
  element("online-whatsapp-items").addEventListener("click", function(event) {
    var button = event.target.closest('[data-item="remove"]');
    if (!button || orderRows().length < 2) return;
    button.closest(".online-whatsapp-item").remove();
    updateOrderTotal();
  });

  return { openAdLink:openAdLink, copyAdField:copyAdField, openWhatsAppOrder:openWhatsAppOrder,
    renderOrderCosts:renderOrderCosts, saveOrderCosts:saveOrderCosts };
}());
