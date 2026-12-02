var onlineStorefrontAnalytics = (function() {
  var panel = document.getElementById("online-storefront-analytics");
  if (!panel) return null;

  function element(name) { return document.getElementById("online-analytics-" + name); }
  var pageSize = 25;
  var offset = 0;
  var sequence = 0;
  var period;
  var loaded = false;

  function render(report) {
    var number = onlineFinanceNumber.format;
    var totals = report.events || {};
    var cards = [
      ["Páginas vistas", totals.page_view],
      ["Visitas com consentimento", totals.visit],
      ["Vistas de ficha", totals.product_view],
      ["Cliques no catálogo", totals.catalog_click],
      ["Cliques em Adicionar", totals.add_click],
      ["Adições ao carrinho", totals.cart_add],
      ["Cliques WhatsApp na ficha", totals.whatsapp_product],
      ["Cliques em Confirmar encomenda", totals.checkout_click],
      ["Cliques WhatsApp após encomenda", totals.whatsapp_order]
    ].map(function(row) {
      return '<div><dt>' + row[0] + '</dt><dd>' + number(row[1] || 0) + '</dd></div>';
    }).join("");

    var rows = report.products.map(function(product) {
      return '<tr><th scope="row">' + escapeDespesaHtml(product.name) + '</th>' +
        ["catalog_clicks", "entries", "views", "cart_adds", "whatsapp", "orders", "paid"].map(function(key) {
          return '<td>' + number(product[key]) + '</td>';
        }).join("") + '</tr>';
    }).join("");
    return '<dl class="online-finance-kpis">' + cards + '</dl>' +
      (rows ? '<div class="online-finance-table" tabindex="0" role="region" aria-label="Desempenho por produto"><table>' +
        '<thead><tr><th>Produto</th><th>Cliques no catálogo</th><th>Entradas na ficha</th><th>Vistas</th><th>Adições</th>' +
        '<th>WhatsApp na ficha</th><th>Encomendas</th><th>Pagas</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
        : '<p class="online-finance-note">Sem atividade por produto neste período e origem.</p>');
  }

  async function load() {
    if (!period || !panel.open || period.organization !== getAzulOrganizationId()) return;
    var current = ++sequence;
    var organization = period.organization;
    var status = element("status");
    var content = element("report");
    element("pages").hidden = true;
    status.textContent = "A carregar estatísticas da loja…";
    content.textContent = "";

    try {
      var result = await supabaseClient.rpc("get_online_storefront_analytics", {
        p_org_id: organization, p_from: period.from, p_to: period.to, p_source: element("source").value || null,
        p_sort: element("sort").value, p_offset: offset
      });
      if (current !== sequence || organization !== getAzulOrganizationId()) return;
      if (result.error) throw result.error;
      var data = result.data;
      var first = data.first_event_day;
      status.textContent = first
        ? "Primeiro dia de tráfego registado: " + new Intl.DateTimeFormat("pt-AO", { dateStyle: "short", timeZone: "UTC" })
          .format(new Date(first + "T12:00:00Z")) + "."
        : "As métricas de tráfego aparecem após as primeiras páginas vistas ou ações na loja.";
      content.innerHTML = render(data);
      var total = Number(data.total_products);
      element("pages").hidden = total <= pageSize;
      element("prev").disabled = offset === 0;
      element("next").disabled = offset + pageSize >= total;
      element("range").textContent = (offset + 1) + "–" + Math.min(offset + pageSize, total) + " de " + total;
      loaded = true;
    } catch (error) {
      if (current !== sequence || organization !== getAzulOrganizationId()) return;
      status.textContent = "Não foi possível carregar as estatísticas da loja. Volte a aplicar o período.";
    }
  }

  function filtersChanged() {
    offset = 0;
    loaded = false;
    load();
  }

  panel.addEventListener("toggle", function(event) {
    if (event.target === panel && panel.open && !loaded) load();
  });
  element("source").addEventListener("change", filtersChanged);
  element("sort").addEventListener("change", filtersChanged);
  element("prev").addEventListener("click", function() { offset = Math.max(offset - pageSize, 0); load(); });
  element("next").addEventListener("click", function() { offset += pageSize; load(); });

  return {
    reset: function() {
      period = null;
      offset = 0;
      loaded = false;
      sequence++;
      panel.hidden = true;
    },
    setPeriod: function(range) {
      period = range;
      panel.hidden = false;
      if (panel.open) load();
    }
  };
})();
