(function() {
  var states = {
    pending: ["A aguardar confirmação", 0],
    confirmed: ["Confirmada", 1],
    planned: ["Entrega agendada", 1],
    preparing: ["Em preparação", 1],
    shipped: ["Em distribuição", 2],
    delivered: ["Entregue", 3],
    refused: ["Recusada"],
    canceled: ["Cancelada"]
  };
  var refresh = document.getElementById("tracking-refresh");
  var notice = document.getElementById("tracking-notice");
  var output = document.getElementById("tracking-result");
  var progress = document.getElementById("tracking-progress");
  var title = document.getElementById("tracking-title-label") || document.getElementById("tracking-title");
  var timing = document.getElementById("tracking-timing");
  var store = document.getElementById("tracking-store");
  var sequence = 0;

  function render(order) {
    var state = states[order.status];
    title.textContent = "Encomenda " + order.order_number;
    document.getElementById("tracking-state").textContent = state[0];
    store.textContent = order.store_name || "";
    store.hidden = !store.textContent;
    progress.hidden = state.length === 1;
    Array.from(progress.children).forEach(function(step, index) {
      if (index === state[1]) step.setAttribute("aria-current", "step");
      else step.removeAttribute("aria-current");
    });

    var date = Date.parse(order.scheduled_for);
    timing.textContent = Number.isFinite(date)
      ? "Entrega agendada para " + new Intl.DateTimeFormat("pt-AO", {
        dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Luanda"
      }).format(date)
      : (order.delivery_eta ? "Prazo estimado de entrega: " + order.delivery_eta : "");
    timing.hidden = !timing.textContent;
    output.hidden = false;
    notice.textContent = "";
  }

  function clearOrder() {
    output.hidden = true;
    store.hidden = true;
    title.textContent = "Acompanhar encomenda";
  }

  async function load() {
    var request = ++sequence;
    var key = window.location.hash.slice(1);
    refresh.hidden = !/^[0-9a-f]{64}$/.test(key);
    if (refresh.hidden) {
      clearOrder();
      notice.textContent = "Abra o link de acompanhamento da sua encomenda.";
      return;
    }
    refresh.disabled = true;
    notice.textContent = "A consultar o estado…";
    try {
      var order = await storefrontRpc("get_storefront_order_status", { p_tracking_key: key });
      if (request !== sequence) return;
      if (order && Object.hasOwn(states, order.status)) render(order);
      else {
        clearOrder();
        notice.textContent = "Encomenda indisponível. Confira o link recebido.";
      }
    } catch (error) {
      if (request === sequence) notice.textContent = "Não foi possível consultar o estado. Tente novamente.";
    } finally {
      if (request === sequence) refresh.disabled = false;
    }
  }

  refresh.addEventListener("click", load);
  window.addEventListener("hashchange", function() {
    clearOrder();
    load();
  });
  load();
})();
