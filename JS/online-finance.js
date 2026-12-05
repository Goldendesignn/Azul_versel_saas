var onlineFinanceRequest = 0;
var onlineFinanceNumber = new Intl.NumberFormat("pt-AO", { maximumFractionDigits: 2 });
var onlineFinanceDate = new Intl.DateTimeFormat("pt-AO", { day: "2-digit", month: "2-digit", timeZone: "UTC" });

function getOnlineFinanceDates() {
  return ["online-finance-from", "online-finance-to"].map(function(id) { return document.getElementById(id); });
}

function fillOnlineFinancePeriod(days) {
  var parts = new Intl.DateTimeFormat("en", { timeZone: "Africa/Luanda", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts();
  var date = Object.fromEntries(parts.map(function(part) { return [part.type, part.value]; }));
  var today = date.year + "-" + date.month + "-" + date.day;
  var from = new Date(today + "T12:00:00Z");
  from.setUTCDate(from.getUTCDate() - days + 1);
  var controls = getOnlineFinanceDates();
  controls[0].value = from.toISOString().slice(0, 10);
  controls[1].value = today;
}

function setOnlineFinancePeriod(days) {
  fillOnlineFinancePeriod(days);
  loadOnlineFinance();
}

function onlineFinanceMoney(value) {
  return onlineFinanceNumber.format(Number(value) || 0) + " Kz";
}

function onlineFinanceRatios(spend, paid, received) {
  return spend > 0 && paid > 0
    ? [onlineFinanceMoney(spend / paid), onlineFinanceNumber.format(received / spend) + "×"]
    : ["—", "—"];
}

function renderOnlineOrderIndicators(report) {
  var outcome = report.order_kpis;
  if (!outcome) return "";
  var number = onlineFinanceNumber.format;
  function rate(numerator, denominator) {
    return denominator > 0 ? number(numerator * 100 / denominator) + "%" : "—";
  }
  function share(numerator, denominator, label) {
    return number(numerator) + " de " + number(denominator) + " " + label;
  }
  var rates = [
    ["Encomendas registadas", number(report.orders), "Criadas no período"],
    ["Taxa de encomenda", rate(outcome.completed_attempts, outcome.attempts),
      share(outcome.completed_attempts, outcome.attempts, "tentativas recebidas")],
    ["Taxa de entrega", rate(outcome.delivered, report.orders),
      share(outcome.delivered, report.orders, "encomendas registadas")],
    ["Taxa de recusa", rate(outcome.refused, report.orders),
      share(outcome.refused, report.orders, "encomendas registadas")]
  ];
  var counts = [
    ["Pendentes", outcome.pending],
    ["Confirmadas ou em preparação", outcome.in_preparation],
    ["Em distribuição", outcome.in_route],
    ["Entregues", outcome.delivered],
    ["Recusadas", outcome.refused],
    ["Canceladas", report.canceled],
    ["Expedições registadas", outcome.shipped],
    ["Com pagamento recebido", outcome.paid]
  ];
  return '<section class="online-finance-block" aria-labelledby="online-order-indicators-title">' +
    '<h3 id="online-order-indicators-title">Encomendas e entregas</h3>' +
    '<dl class="online-finance-kpis">' + rates.map(function(row) {
      return '<div><dt>' + row[0] + '</dt><dd>' + row[1] + '</dd><small>' + row[2] + '</small></div>';
    }).join("") + '</dl>' +
    '<dl class="online-finance-pairs online-order-indicators">' + counts.map(function(row) {
      return '<div><dt>' + row[0] + '</dt><dd>' + number(row[1]) + '</dd></div>';
    }).join("") + '</dl>' +
    '<details class="online-finance-help"><summary>Como são calculados os indicadores</summary>' +
      '<p>Os estados e pagamentos são os atuais das encomendas criadas no período. As expedições incluem as que já foram entregues ou recusadas depois de sair para entrega.</p>' +
      '<p>A taxa de encomenda usa as tentativas recebidas pelo servidor a partir da ativação deste indicador. Uma nova tentativa com a mesma referência só conta uma vez.</p></details></section>';
}

function renderOnlineFinanceReport(report) {
  var counts = onlineFinanceNumber.format;
  var money = onlineFinanceMoney;
  var ratios = onlineFinanceRatios(report.measured_spend, report.measured_paid, report.measured_received);
  var kpis = [
    ["Valor recebido", money(report.received), "Pagamentos registados no período"],
    ["Por receber", money(report.open_amount), "Pedidos do período ainda em aberto"],
    ["Despesas ligadas", money(report.costs), "Publicidade, entregas, embalagens e outros custos registados"],
    ["Saldo parcial", money(Number(report.received) - Number(report.costs)), "Recebimentos menos despesas ligadas"],
    ["Pedidos registados", counts(report.orders), counts(report.canceled) + " cancelados"],
    ["Pedidos pagos", counts(report.paid), "Pela data do recebimento"],
    ["Publicidade registada", money(report.ads_spend), "Despesas ligadas como publicidade"],
    ["CPA com despesas registadas", ratios[0], "Despesa publicitária registada por pedido pago atribuído"]
  ];

  var categories = [["ads", "Publicidade"], ["delivery", "Entregas"], ["packaging", "Embalagens"], ["other", "Outros"]];
  var costs = categories.map(function(row) {
    return '<div><dt>' + row[1] + '</dt><dd>' + money((report.costs_by_kind || {})[row[0]]) + '</dd></div>';
  }).join("");
  var cards = kpis.map(function(row) {
    return '<div><dt>' + row[0] + '</dt><dd>' + row[1] + '</dd><small>' + row[2] + '</small></div>';
  }).join("");
  var campaignRows = (report.campaigns || []).map(function(row) {
    var metrics = onlineFinanceRatios(row.spend, row.paid, row.received);
    return '<tr><th scope="row">' + escapeDespesaHtml(row.campaign_id) + '</th><td>' + money(row.spend) +
      '</td><td>' + counts(row.paid) + '</td><td>' + money(row.received) + '</td><td>' + metrics[0] + '</td><td>' + metrics[1] + '</td></tr>';
  }).join("");
  var productRows = (report.products || []).map(function(row) {
    return '<tr><th scope="row">' + escapeDespesaHtml(row.name || "Produto") + '</th><td>' + counts(row.units) +
      '</td><td>' + money(row.subtotal) + '</td></tr>';
  }).join("");

  var days = report.daily || [];
  var max = Math.max(1, ...days.map(function(day) { return Math.max(day.received, Math.abs(day.costs)); }));
  var daily = days.slice().reverse().map(function(day) {
    function bar(amount) {
      var width = Math.round(Math.abs(amount) * 100 / max);
      return '<div class="online-finance-meter" aria-hidden="true"><i style="width:' + width + '%"></i></div>';
    }
    return '<tr><th scope="row">' + onlineFinanceDate.format(new Date(day.day + "T12:00:00Z")) +
      '</th><td>' + counts(day.orders) + '</td><td>' + counts(day.canceled) + '</td><td>' + counts(day.paid) + '</td><td>' + money(day.received) + bar(day.received) +
      '</td><td>' + money(day.costs) + bar(day.costs) + '</td><td>' + counts(day.whatsapp) + '</td></tr>';
  }).join("");
  var first = report.first_activity_day;
  var activitySource = first
    ? "Primeiro registo de vistas e adições: " + onlineFinanceDate.format(new Date(first + "T12:00:00Z")) + "."
    : "As vistas e adições surgem à medida que os primeiros eventos são registados.";

  return renderOnlineOrderIndicators(report) + '<dl class="online-finance-kpis">' + cards + '</dl>' +
    '<section class="online-finance-block" id="online-campaign-report"><h3>Resultados das promoções</h3>' +
      '<p class="online-finance-note" role="status">A carregar campanhas…</p></section>' +
    '<div class="online-finance-split"><section class="online-finance-block"><h3>Atividade medida pelo Pixel Meta</h3>' +
      '<dl class="online-finance-pairs"><div><dt>Vistas de produto</dt><dd>' + counts(report.product_views) + '</dd></div>' +
      '<div><dt>Adições ao carrinho</dt><dd>' + counts(report.cart_adds) + '</dd></div>' +
      '<div><dt>Cliques WhatsApp na ficha</dt><dd>' + counts(report.whatsapp_clicks) + '</dd></div></dl>' +
      '<p class="online-finance-note">Eventos registados com consentimento de publicidade. ' + activitySource + '</p></section>' +
      '<section class="online-finance-block"><h3>Despesas por tipo</h3><dl class="online-finance-pairs">' + costs + '</dl>' +
      '<p class="online-finance-note">Inclui as despesas que foram ligadas à venda online em Despesas.</p></section></div>' +
    '<section class="online-finance-block"><h3>Campanhas com despesas registadas</h3>' +
      '<p class="online-finance-note">' + counts(report.paid_with_campaign) + ' pedidos pagos com ID de campanha · ' +
      counts(report.measured_paid) + ' com despesa da campanha registada · ROAS observado ' + ratios[1] + '</p>' +
      (campaignRows ? '<div class="online-finance-table"><table><thead><tr><th>ID</th><th>Publicidade</th><th>Pagos</th>' +
        '<th>Recebido</th><th>CPA</th><th>ROAS</th></tr></thead><tbody>' + campaignRows + '</tbody></table></div>'
        : '<p class="online-finance-note">Sem despesas publicitárias ou pedidos pagos com campanha identificada no período.</p>') +
      '<details class="online-finance-help"><summary>Como ligar uma campanha</summary>' +
        '<p>Use o parâmetro <code>campaign_id</code> nos links da campanha e registe a despesa em Kz com o mesmo ID. O CPA e o ROAS usam os pedidos pagos atribuídos e as despesas registadas para essas campanhas.</p></details></section>' +
    '<details class="online-finance-block"><summary>Evolução diária</summary><div class="online-finance-table"><table>' +
      '<thead><tr><th>Data</th><th>Pedidos</th><th>Cancelados</th><th>Pagos</th><th>Recebido</th><th>Despesas</th><th>Cliques WhatsApp</th></tr></thead>' +
      '<tbody>' + daily + '</tbody></table></div></details>' +
    '<section class="online-finance-block"><h3>Produtos em pedidos pagos</h3>' +
      (productRows ? '<div class="online-finance-table"><table><thead><tr><th>Produto</th><th>Unidades</th><th>Subtotal dos artigos</th></tr></thead>' +
        '<tbody>' + productRows + '</tbody></table></div>'
        : '<p class="online-finance-note">Sem artigos em pedidos pagos no período.</p>') + '</section>';
}

async function loadOnlineFinance(event) {
  if (event) event.preventDefault();
  var request = ++onlineFinanceRequest;
  var organization = getAzulOrganizationId();
  var content = document.getElementById("online-finance-report");
  var status = document.getElementById("online-finance-status");
  var expense = document.getElementById("online-finance-expense");
  if (!content || !organization) return;
  var dates = getOnlineFinanceDates();
  if (!dates[0].value || !dates[1].value) fillOnlineFinancePeriod(30);
  var from = dates[0].value;
  var to = dates[1].value;
  resetOnlineMetaAds();
  window.onlineAdPerformance?.reset();
  window.onlineStorefrontAnalytics?.reset();
  content.hidden = true;
  expense.hidden = true;
  if (to < from || (Date.parse(to) - Date.parse(from)) / 86400000 > 365) {
    status.textContent = "Selecione um período válido de até 366 dias.";
    return;
  }
  status.textContent = "A carregar relatório…";

  try {
    var result = await supabaseClient.rpc("get_online_finance_report", { p_org_id: organization, p_from: from, p_to: to });
    if (request !== onlineFinanceRequest || organization !== getAzulOrganizationId()) return;
    if (result.error) throw result.error;
    content.innerHTML = renderOnlineFinanceReport(result.data);
    content.hidden = false;
    status.textContent = "";
    expense.hidden = !canAccessAzulPage("depenses") || !canRunAzulAction("expense:create");
    loadOnlineMetaAds({ organization: organization, from: from, to: to });
    window.onlineAdPerformance?.setPeriod({ organization: organization, from: from, to: to });
    window.onlineCampaigns?.report(organization, from, to, request);
    window.onlineStorefrontAnalytics?.setPeriod({ organization: organization, from: from, to: to });
  } catch (error) {
    if (request !== onlineFinanceRequest || organization !== getAzulOrganizationId()) return;
    status.textContent = error.code === "42501" ? "Relatório disponível para o proprietário da organização."
      : "Não foi possível carregar o relatório. Tente novamente em Aplicar.";
  }
}

function updateOnlineExpenseFields() {
  document.getElementById("dep-online-campaign-field").hidden = document.getElementById("dep-online-kind").value !== "ads";
}

function clearOnlineExpenseFields() {
  document.getElementById("dep-online-kind").value = "";
  document.getElementById("dep-online-campaign").value = "";
  updateOnlineExpenseFields();
}

async function openOnlineFinanceExpense() {
  if (!canAccessAzulPage("depenses") || !requireAzulAction("expense:create", "registar despesa")) return;
  await goTo("depenses", null);
  document.getElementById("dep-online-kind").value = "ads";
  updateOnlineExpenseFields();
  document.getElementById("dep-online-kind").focus();
}
