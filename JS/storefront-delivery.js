var storefrontDeliveryRates = (function() {
  var esc = storefrontPromotions.escape;
  var dialog;
  var settings;
  var search;
  var list;
  var summary;
  var help;
  var other;
  var support;
  var number = new Intl.NumberFormat("pt-AO", { maximumFractionDigits: 2 }).format;

  function feeLabel(fee) {
    return fee == null ? "A confirmar" : fee === 0 ? "Grátis" : number(fee) + " Kz";
  }

  function helpLink(phone, area) {
    var digits = String(phone || "").replace(/\D/g,"").replace(/^00/,"");
    if (!/^[1-9][0-9]{7,14}$/.test(digits)) return "";
    var text = "Olá! Podem confirmar se fazem entrega" +
      (area ? " em " + area.slice(0,100) : " no meu bairro") + " e indicar o valor e o prazo?";
    return "https://wa.me/" + digits + "?text=" + encodeURIComponent(text);
  }

  function create() {
    dialog = document.createElement("dialog");
    dialog.className = "storefront-delivery-dialog";
    dialog.setAttribute("aria-labelledby","storefront-delivery-title");
    dialog.innerHTML =
      '<div class="storefront-delivery-dialog-head"><h2 id="storefront-delivery-title">Tarifas de entrega</h2>' +
        '<button type="button" class="storefront-delivery-close" aria-label="Fechar tarifas de entrega">' + storefrontIcons.svg("x") + '</button></div>' +
      '<div class="storefront-delivery-dialog-body"><label for="storefront-delivery-search">Procurar bairro, zona ou município</label>' +
        '<input id="storefront-delivery-search" type="search" maxlength="100" placeholder="Ex.: Talatona" autocomplete="off">' +
        '<p class="storefront-delivery-count" role="status"></p><ul class="storefront-delivery-list" role="list"></ul>' +
        '<div class="storefront-delivery-unlisted"><p></p><button type="button" class="storefront-delivery-secondary" hidden>Não encontro o meu bairro</button>' +
        '<a target="_blank" rel="noopener noreferrer" hidden>' + storefrontIcons.svg("message-circle") + 'Pedir tarifa pelo WhatsApp</a></div></div>';
    document.body.append(dialog);
    search = dialog.querySelector("input");
    list = dialog.querySelector("ul");
    summary = dialog.querySelector(".storefront-delivery-count");
    help = dialog.querySelector(".storefront-delivery-unlisted p");
    other = dialog.querySelector(".storefront-delivery-unlisted button");
    support = dialog.querySelector(".storefront-delivery-unlisted a");
    dialog.querySelector(".storefront-delivery-close").addEventListener("click",function() { dialog.close(); });
    dialog.addEventListener("click",function(event) { if (event.target === dialog) dialog.close(); });
    search.addEventListener("input",render);
    list.addEventListener("click",function(event) {
      var trigger = event.target.closest("[data-delivery-choice]");
      if (!trigger) return;
      var zone = settings.zones[Number(trigger.dataset.deliveryChoice)];
      var key = storefrontDeliverySearchKey(search.value);
      var alias = zone.aliases.find(function(name) { return storefrontDeliverySearchKey(name) === key; });
      dialog.close();
      settings.choose(zone,alias || zone.name);
    });
    other.addEventListener("click",function() {
      dialog.close();
      settings.chooseUnknown(search.value.trim());
    });
  }

  function render() {
    var query = storefrontDeliverySearchKey(search.value).split(" ").filter(Boolean);
    var items = settings.zones.map(function(zone,index) { return { zone:zone, index:index }; }).filter(function(item) {
      var zone = item.zone;
      var place = storefrontDeliverySearchKey([zone.name,zone.municipality].concat(zone.aliases).join(" "));
      return query.every(function(word) { return place.includes(word); });
    });
    var selected = storefrontDeliveryZone(settings.zones,settings.selected);
    list.innerHTML = items.map(function(item) {
      var zone = item.zone;
      var places = zone.aliases.join(", ");
      var active = zone === selected;
      return '<li><button type="button" data-delivery-choice="' + item.index + '" aria-pressed="' + active + '">' +
        '<span class="storefront-delivery-place"><strong>' + esc(zone.name) + '</strong>' +
        (zone.municipality ? '<small>' + esc(zone.municipality) + '</small>' : '') +
        (places ? '<small>' + esc(places) + '</small>' : '') + '</span>' +
        '<span class="storefront-delivery-price"><strong>' + esc(feeLabel(zone.fee)) + '</strong>' +
        '<small>' + esc(zone.eta || "Prazo a confirmar") + '</small></span></button></li>';
    }).join("");
    summary.textContent = items.length ? items.length + (items.length === 1 ? " zona de entrega" : " zonas de entrega") :
      (settings.zones.length ? "Nenhuma zona corresponde à pesquisa." : "A loja confirma os preços de entrega por mensagem.");
    help.textContent = settings.zones.length ? "Se o seu bairro não estiver na lista, a loja pode confirmar a disponibilidade, o preço e o prazo." : "";
    other.hidden = typeof settings.chooseUnknown !== "function";
    var url = helpLink(settings.phone,search.value.trim());
    support.hidden = !url;
    if (url) support.href = url;
    else support.removeAttribute("href");
  }

  function open(options) {
    if (!dialog) create();
    settings = options;
    search.value = "";
    render();
    if (!dialog.open) dialog.showModal();
    if (!window.matchMedia("(pointer: coarse)").matches) search.focus();
  }

  return { open:open, feeLabel:feeLabel };
}());
