var onlineAdPerformance = (function() {
  var panel = document.getElementById("online-ad-performance");
  var status = document.getElementById("online-ad-performance-status");
  var report = document.getElementById("online-ad-performance-report");
  var period;
  var sequence = 0;
  var loaded = false;

  function amount(value) { return Number(value) || 0; }

  function metaMoney(value, currency) {
    if (value == null) return "—";
    return currency === "AOA" ? onlineFinanceMoney(value) :
      onlineFinanceNumber.format(value) + " " + escapeDespesaHtml(currency || "");
  }

  function kpis(rows) {
    return '<dl class="online-finance-kpis">' + rows.map(function(row) {
      return '<div><dt>' + row[0] + '</dt><dd>' + row[1] + '</dd><small>' + row[2] + '</small></div>';
    }).join("") + '</dl>';
  }

  function table(labels, rows) {
    return '<div class="online-finance-table" tabindex="0" role="region" aria-label="' + labels[0] + '">' +
      '<table><thead><tr>' + labels.map(function(label) { return '<th scope="col">' + label + '</th>'; }).join("") +
      '</tr></thead><tbody>' + rows.map(function(row) {
        return '<tr><th scope="row">' + row[0] + '</th>' +
          row.slice(1).map(function(cell) { return '<td>' + cell + '</td>'; }).join("") + '</tr>';
      }).join("") + '</tbody></table></div>';
  }

  function knownCostTotal(row) {
    return amount(row.purchase_cost) + amount(row.delivery_cost) + amount(row.packaging_cost);
  }

  function profit(row, includeSpend, hasSpend) {
    var unchecked = amount(row.missing_purchase) + amount(row.missing_delivery) + amount(row.missing_packaging);
    var net = amount(row.received) - knownCostTotal(row) - (includeSpend ? amount(row.spend) : 0);
    return onlineFinanceMoney(net) + (unchecked || !hasSpend ? '<small>Parcial</small>' : "");
  }

  function render(data) {
    var number = onlineFinanceNumber.format;
    var coverage = data.orders ? number(100 * data.attributed / data.orders) + "%" : "—";
    var currency = data.currency;
    var adRows = (data.ads || []).map(function(ad) {
      var name = escapeDespesaHtml(ad.name || "Anúncio " + ad.ad_id);
      var description = [ad.campaign_name, ad.ad_id].filter(Boolean).join(" · ");
      var canUseSpend = currency === "AOA" && ad.spend != null;
      var cpa = amount(ad.paid) > 0 && ad.spend != null ? metaMoney(ad.spend / ad.paid, currency) : "—";
      return [
        name + '<small>' + escapeDespesaHtml(description) + '</small>',
        metaMoney(ad.spend, currency), ad.link_clicks == null ? "—" : number(ad.link_clicks),
        number(ad.entries), number(ad.orders), number(ad.delivered), number(ad.refused), number(ad.paid),
        onlineFinanceMoney(ad.received), cpa, profit(ad,canUseSpend,canUseSpend)
      ];
    });
    var productRows = (data.products || []).map(function(product) {
      return [
        escapeDespesaHtml(product.name), number(product.paid_units), onlineFinanceMoney(product.received),
        onlineFinanceMoney(product.purchase_cost), onlineFinanceMoney(product.delivery_cost),
        onlineFinanceMoney(product.packaging_cost), metaMoney(product.spend,"AOA"),
        profit(product, true, data.meta_synced && currency === "AOA" && amount(data.unallocated_ads) === 0)
      ];
    });
    return kpis([
      ["Encomendas com anúncio identificado", number(data.attributed), "De " + number(data.orders) + " encomendas · " + coverage],
      ["Encomendas WhatsApp manuais", number(data.manual_whatsapp), "Criadas a partir de conversas no período"]
    ]) +
      '<h4>Desempenho por anúncio</h4>' +
      (data.meta_synced ? "" : '<p class="online-finance-note">Sincronize a Meta acima para obter gastos e cliques por anúncio.</p>') +
      (adRows.length ? table(["Anúncio","Gasto Meta","Cliques no link","Entradas na ficha","Encomendas","Entregues",
        "Recusadas","Pagas","Recebido","Custo por pago","Margem"], adRows) :
        '<p class="online-finance-note">Sem entradas ou encomendas com anúncio identificado neste período.</p>') +
      (data.ad_count > adRows.length ? '<p class="online-finance-note">A mostrar ' + adRows.length + ' de ' +
        number(data.ad_count) + ' anúncios, ordenados por gasto e entradas.</p>' : "") +
      '<h4>Margem por produto</h4>' +
      (productRows.length ? table(["Produto","Unidades pagas","Recebido","Custo dos artigos","Entrega e retorno","Embalagem",
        "Publicidade atribuída","Margem"], productRows) :
        '<p class="online-finance-note">Sem dados por produto neste período.</p>') +
      (amount(data.unallocated_ads) > 0 ? '<p class="online-finance-note">' + onlineFinanceMoney(data.unallocated_ads) +
        ' de publicidade sem entradas por produto. Esse gasto aparece por anúncio.</p>' : "") +
      '<details class="online-finance-help"><summary>Como são calculados os resultados</summary>' +
      '<p>Os cliques vêm da Meta' + (data.timezone ? ' (' + escapeDespesaHtml(data.timezone) + ')' : '') +
        '. O Azul conta entradas na ficha por anúncio sem ID de visitante. A diferença pode incluir carregamentos interrompidos, horários e formas de contagem.</p>' +
      '<p>As encomendas do período são apresentadas com o estado e o pagamento atuais. O custo por pago usa apenas encomendas com pagamento registado e anúncio identificado.</p>' +
      '<p>A margem usa os recebimentos, o preço de compra guardado na encomenda, os custos reais de entrega e embalagem e o gasto Meta em Kz. Registe os custos na encomenda, incluindo devoluções e recusas. Custos em falta tornam a margem parcial.</p>' +
      '<p>Nos pedidos com vários produtos, os recebimentos e os custos comuns são repartidos pelo valor dos artigos. Os gastos dos anúncios são repartidos pelas entradas de cada produto.</p></details>';
  }

  async function load(message) {
    if (!period || !panel.open || period.organization !== getAzulOrganizationId()) return;
    var current = ++sequence;
    var context = period;
    status.textContent = "A carregar desempenho dos anúncios…";
    try {
      var result = await supabaseClient.rpc("get_online_ad_performance", {
        p_org_id: context.organization, p_from: context.from, p_to: context.to
      });
      if (current !== sequence || context.organization !== getAzulOrganizationId()) return;
      if (result.error || !result.data) throw result.error;
      report.innerHTML = render(result.data);
      status.textContent = message || "";
      loaded = true;
    } catch {
      if (current === sequence) status.textContent = "Não foi possível carregar o relatório. Volte a aplicar o período.";
    }
  }

  function reset() {
    sequence++;
    period = null;
    loaded = false;
    panel.hidden = true;
    report.replaceChildren();
  }

  function setPeriod(context) {
    period = context;
    panel.hidden = false;
    if (panel.open) load();
  }

  function refresh(context, message) {
    if (!period || context.organization !== period.organization || context.from !== period.from || context.to !== period.to) return;
    loaded = false;
    if (panel.open) load(message);
  }

  panel.addEventListener("toggle", function() { if (panel.open && !loaded) load(); });
  return { reset:reset, setPeriod:setPeriod, refresh:refresh };
}());
