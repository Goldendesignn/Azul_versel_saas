var onlineMetaAdsContext;
var onlineMetaAdsOrganization;
var onlineMetaAdsOperation;

function onlineMetaAdsElement(name) {
  return document.getElementById("online-meta-ads" + (name ? "-" + name : ""));
}

function resetOnlineMetaAds() {
  onlineMetaAdsContext = null;
  onlineMetaAdsElement().hidden = true;
}

function isCurrentOnlineMetaAds(context) {
  return context === onlineMetaAdsContext && context.organization === getAzulOrganizationId();
}

function setOnlineMetaAdsStatus(message, failed) {
  var status = onlineMetaAdsElement("status");
  status.textContent = message;
  status.classList.toggle("online-meta-ads-status-error", !!failed);
}

function setOnlineMetaAdsBusy() {
  ["sync", "save", "disconnect"].forEach(function(name) {
    onlineMetaAdsElement(name).disabled = !!onlineMetaAdsOperation;
  });
}

function renderOnlineMetaAdsReport(report) {
  var counts = onlineFinanceNumber.format;
  function money(value) {
    return report.currency === "AOA" ? onlineFinanceMoney(value) : counts(value) + " " + escapeDespesaHtml(report.currency);
  }
  function ratio(value, total) {
    return total > 0 ? counts(value * 100 / total) + "%" : "—";
  }
  function cpa(row) {
    return row.spend > 0 && row.paid > 0 ? money(row.spend / row.paid) : "—";
  }
  function roas(row) {
    return report.currency === "AOA" && row.spend > 0 && row.paid > 0 ? counts(row.received / row.spend) + "×" : "—";
  }

  var totals = { spend: 0, impressions: 0, clicks: 0, link_clicks: 0, paid: 0, received: 0 };
  report.campaigns.forEach(function(row) {
    Object.keys(totals).forEach(function(key) { totals[key] += Number(row[key]) || 0; });
  });
  var cards = [
    ["Gasto na Meta", money(totals.spend), "Conta publicitária no período"],
    ["Impressões", counts(totals.impressions), "Vezes que os anúncios foram exibidos"],
    ["Cliques no link", counts(totals.link_clicks), "CTR do link " + ratio(totals.link_clicks, totals.impressions)],
    ["Cliques nos anúncios", counts(totals.clicks), "Inclui todos os tipos de clique"],
    ["Pedidos pagos atribuídos", counts(totals.paid), "Recebidos no Azul " + onlineFinanceMoney(totals.received)],
    ["CPA observado", cpa(totals), "Gasto Meta por pedido pago atribuído"],
    ["ROAS observado", roas(totals), report.currency === "AOA" ? "Recebido por kwanza gasto na Meta" : "Requer despesas e vendas na mesma moeda"]
  ].map(function(card) {
    return '<div><dt>' + card[0] + '</dt><dd>' + card[1] + '</dd><small>' + card[2] + '</small></div>';
  }).join("");
  var rows = report.campaigns.slice(0, 100).map(function(row) {
    return '<tr><th scope="row">' + escapeDespesaHtml(row.name || "Campanha") + '<small>' +
      escapeDespesaHtml(row.campaign_id) + '</small></th><td>' + money(row.spend) +
      '</td><td>' + counts(row.impressions) + '</td><td>' + counts(row.link_clicks) +
      '</td><td>' + ratio(row.link_clicks, row.impressions) + '</td><td>' + counts(row.paid) +
      '</td><td>' + onlineFinanceMoney(row.received) + '</td><td>' + cpa(row) + '</td><td>' + roas(row) + '</td></tr>';
  }).join("");

  return '<dl class="online-finance-kpis">' + cards + '</dl>' +
    (rows ? '<div class="online-finance-table" tabindex="0" role="region" aria-label="Campanhas Meta por gasto"><table>' +
      '<thead><tr><th>Campanha</th><th>Gasto</th><th>Impressões</th><th>Cliques no link</th><th>CTR</th>' +
      '<th>Pagos</th><th>Recebido</th><th>CPA</th><th>ROAS</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
      : '<p class="online-finance-note">A Meta não devolveu campanhas com atividade no período.</p>') +
    (report.campaigns.length > 100 ? '<p class="online-finance-note">A mostrar as 100 campanhas com maior gasto. Os totais incluem todas.</p>' : '') +
    '<details class="online-finance-help"><summary>Atribuir pedidos às campanhas</summary>' +
    '<p>Em <strong>Produtos → Link para Meta Ads</strong>, copie a ficha e os parâmetros do URL para o anúncio. ' +
    'O Azul usa os IDs e o consentimento do visitante para atribuir o pedido. Uma encomenda entra no CPA após o registo do pagamento.</p>' +
    '<p>A Meta usa a data e a moeda da conta publicitária. O Azul usa a data do recebimento em Angola. Os gastos importados ficam neste relatório.</p></details>';
}

async function loadOnlineMetaAds(context, options) {
  options = options || {};
  if (context.organization !== getAzulOrganizationId()) return;
  onlineMetaAdsContext = context;
  if (onlineMetaAdsOrganization !== context.organization) {
    onlineMetaAdsOrganization = context.organization;
    onlineMetaAdsElement("settings").open = false;
    onlineMetaAdsElement("account").value = "";
    onlineMetaAdsElement("token").value = "";
  }

  try {
    var result = await supabaseClient.rpc("get_online_meta_ads_report", {
      p_org_id: context.organization, p_from: context.from, p_to: context.to
    });
    if (!isCurrentOnlineMetaAds(context)) return;
    if (result.error) {
      if (result.error.code === "42501") onlineMetaAdsElement().hidden = true;
      else {
        onlineMetaAdsElement().hidden = false;
        ["settings", "sync", "report"].forEach(function(name) { onlineMetaAdsElement(name).hidden = true; });
        onlineMetaAdsElement("account-status").textContent = "";
        setOnlineMetaAdsStatus("Não foi possível carregar a ligação Meta. Tente novamente em Aplicar.", true);
      }
      return;
    }

    var data = result.data;
    var connected = !!data.account_id;
    var hasReport = Array.isArray(data.campaigns);
    onlineMetaAdsElement().hidden = false;
    onlineMetaAdsElement("settings").hidden = !data.store_exists;
    onlineMetaAdsElement("sync").hidden = !connected;
    onlineMetaAdsElement("disconnect").hidden = !connected;
    onlineMetaAdsElement("summary").textContent = connected ? "Gerir ligação Meta" : "Ligar conta publicitária";
    if (options.resetFields || !onlineMetaAdsElement("settings").open) onlineMetaAdsElement("account").value = data.account_id || "";
    onlineMetaAdsElement("account-status").textContent = connected
      ? (data.account_name || "Conta " + data.account_id) + " · " + data.currency + (data.timezone ? " · " + data.timezone : "")
      : (data.store_exists ? "Ligue a sua conta para importar os dados da Meta." : "Guarde a loja antes de ligar a conta.");
    var report = onlineMetaAdsElement("report");
    report.hidden = !hasReport;
    if (hasReport) report.innerHTML = renderOnlineMetaAdsReport(data);
    setOnlineMetaAdsStatus(hasReport ? "Última sincronização " + new Date(data.synced_at).toLocaleString("pt-AO", { timeZone: "Africa/Luanda" })
      : (connected ? "Dados por sincronizar para este período." : ""));
    setOnlineMetaAdsBusy();

    var needsSync = !hasReport || Date.now() - Date.parse(data.synced_at) >= 3600000;
    if (!options.skipSync && connected && needsSync && !onlineMetaAdsOperation) {
      await runOnlineMetaAdsAction(context, "sync");
    }
  } catch {
    if (!isCurrentOnlineMetaAds(context)) return;
    onlineMetaAdsElement().hidden = false;
    ["settings", "sync", "report"].forEach(function(name) { onlineMetaAdsElement(name).hidden = true; });
    onlineMetaAdsElement("account-status").textContent = "";
    setOnlineMetaAdsStatus("Não foi possível carregar a ligação Meta. Tente novamente em Aplicar.", true);
  }
}

async function runOnlineMetaAdsAction(context, action, credentials) {
  if (!context || !isCurrentOnlineMetaAds(context) || onlineMetaAdsOperation) return;
  onlineMetaAdsOperation = context;
  setOnlineMetaAdsBusy();
  setOnlineMetaAdsStatus({
    connect: "A verificar o acesso à conta Meta…",
    disconnect: "A desligar a conta Meta…",
    sync: "A importar dados da Meta para o período selecionado…"
  }[action]);

  var failure;
  var adSyncError;
  try {
    var result = await supabaseClient.functions.invoke("sync-meta-ads", {
      body: Object.assign({ action: action, organization: context.organization, from: context.from, to: context.to }, credentials)
    });
    if (result.error) {
      var response = result.error.context;
      var body = response && typeof response.json === "function" ? await response.json().catch(function() { return null; }) : null;
      failure = body && typeof body.error === "string" ? body.error : "Não foi possível atualizar a Meta. Tente novamente.";
    } else if (!result.data || result.data.ok !== true) {
      failure = "A Meta não confirmou a operação. Tente novamente.";
    } else {
      adSyncError = result.data.ad_sync_error;
    }
  } catch {
    failure = "Não foi possível atualizar a Meta. Tente novamente.";
  } finally {
    onlineMetaAdsOperation = null;
    setOnlineMetaAdsBusy();
  }

  if (!isCurrentOnlineMetaAds(context)) {
    if (onlineMetaAdsContext) await loadOnlineMetaAds(onlineMetaAdsContext);
    return;
  }
  if (failure) {
    setOnlineMetaAdsStatus(failure, true);
    return;
  }
  if (action !== "sync") onlineMetaAdsElement("settings").open = false;
  if (action !== "connect") window.onlineAdPerformance?.refresh(context,adSyncError);
  await loadOnlineMetaAds(context, { skipSync: action !== "connect", resetFields: action !== "sync" });
}

function syncOnlineMetaAds() {
  runOnlineMetaAdsAction(onlineMetaAdsContext, "sync");
}

function saveOnlineMetaAds(event) {
  event.preventDefault();
  if (onlineMetaAdsOperation) return;
  var token = onlineMetaAdsElement("token");
  var credentials = { account: onlineMetaAdsElement("account").value, token: token.value };
  token.value = "";
  runOnlineMetaAdsAction(onlineMetaAdsContext, "connect", credentials);
}

function disconnectOnlineMetaAds() {
  onlineMetaAdsElement("token").value = "";
  runOnlineMetaAdsAction(onlineMetaAdsContext, "disconnect");
}
