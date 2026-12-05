var onlineDeliveryZones = (function() {
  var maximum = 40;
  var zoneList;
  var addButton;
  var notice;
  var template;

  function setup() {
    if (zoneList) return;
    zoneList = document.getElementById("online-delivery-zones");
    if (!zoneList) return;
    addButton = document.getElementById("online-delivery-add");
    notice = document.getElementById("online-delivery-notice");
    template = document.getElementById("online-delivery-zone-template");
    addButton.addEventListener("click",function() {
      if (zoneList.children.length < maximum) add({}).focus();
    });
    zoneList.addEventListener("click",function(event) {
      var remove = event.target.closest("[data-delivery-remove]");
      if (!remove) return;
      var row = remove.closest("fieldset");
      var next = row.nextElementSibling || row.previousElementSibling;
      row.remove();
      refresh();
      (next?.querySelector("[data-delivery-name]") || addButton).focus();
    });
    zoneList.addEventListener("input",function(event) {
      var row = event.target.closest("fieldset");
      if (row) row.querySelectorAll("[aria-invalid]").forEach(function(field) { field.removeAttribute("aria-invalid"); });
      document.getElementById("online-delivery-error").textContent = "";
    });
  }

  function refresh() {
    var count = zoneList.children.length;
    addButton.disabled = count >= maximum;
    notice.textContent = count === 0 ? "Ainda não há tarifas configuradas." :
      count + (count === 1 ? " zona de entrega" : " zonas de entrega");
  }

  function add(zone) {
    var row = template.content.firstElementChild.cloneNode(true);
    row.querySelector("[data-delivery-name]").value = zone.name || "";
    row.querySelector("[data-delivery-municipality]").value = zone.municipality || "";
    row.querySelector("[data-delivery-fee]").value = zone.fee == null ? "" : String(zone.fee);
    row.querySelector("[data-delivery-eta]").value = zone.eta || "";
    row.querySelector("[data-delivery-aliases]").value = (zone.aliases || []).join("\n");
    zoneList.append(row);
    refresh();
    return row.querySelector("[data-delivery-name]");
  }

  function load(preferences) {
    setup();
    if (!zoneList) return;
    zoneList.replaceChildren();
    storefrontDeliveryZones(preferences).forEach(add);
    document.getElementById("online-delivery-error").textContent = "";
    refresh();
  }

  function invalid(field, message) {
    field.setAttribute("aria-invalid","true");
    document.getElementById("online-delivery-error").textContent = message;
    zoneList.closest("details").open = true;
    field.focus();
    throw new Error(message);
  }

  function read() {
    setup();
    var seen = new Map();
    return Array.from(zoneList.children).map(function(row) {
      var inputs = Object.fromEntries(["name","municipality","fee","eta","aliases"].map(function(key) {
        return [key,row.querySelector("[data-delivery-" + key + "]")];
      }));
      var name = inputs.name.value.trim();
      var municipality = inputs.municipality.value.trim();
      var eta = inputs.eta.value.trim();
      var price = inputs.fee.value.trim();
      var aliases = inputs.aliases.value.split(/\r?\n/).map(function(value) { return value.trim(); }).filter(Boolean);
      if (!name && !municipality && !eta && !price && !aliases.length) return null;
      if (!name) invalid(inputs.name,"Indique o nome do bairro ou da zona.");
      if (aliases.length > 12 || aliases.some(function(alias) { return alias.length > 80; })) {
        invalid(inputs.aliases,"Use até 12 nomes, com até 80 caracteres cada, para " + name + ".");
      }
      if (price && !/^(?:\d{1,10}|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)(?:[.,]\d{1,2})?$/.test(price)) {
        invalid(inputs.fee,"Introduza uma tarifa válida para " + name + ".");
      }
      var fee = price ? Number(price.replace(/[ \u00a0\u202f]/g,"").replace(",",".")) : null;
      if (fee > 1000000000) invalid(inputs.fee,"Introduza uma tarifa válida para " + name + ".");
      var keys = new Set();
      [name].concat(aliases).forEach(function(label,index) {
        var key = storefrontDeliverySearchKey(label);
        var field = index ? inputs.aliases : inputs.name;
        if (seen.has(key)) invalid(field,'O nome "' + label + '" já pertence à zona "' + seen.get(key) + '".');
        keys.add(key);
      });
      keys.forEach(function(key) { seen.set(key,name); });
      var canonical = storefrontDeliverySearchKey(name);
      var aliasesSeen = new Set([canonical]);
      aliases = aliases.filter(function(alias) {
        var key = storefrontDeliverySearchKey(alias);
        if (aliasesSeen.has(key)) return false;
        aliasesSeen.add(key);
        return true;
      });
      return { name:name, fee:fee, ...(eta ? { eta:eta } : {}), ...(municipality ? { municipality:municipality } : {}),
        ...(aliases.length ? { aliases:aliases } : {}) };
    }).filter(Boolean);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded",setup);
  else setup();
  return { load:load, read:read };
}());
