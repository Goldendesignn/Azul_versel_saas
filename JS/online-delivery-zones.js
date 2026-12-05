var onlineDeliveryZones = (function() {
  var maximum = 40;
  var customPlace = "__custom";
  var placesByMunicipality = typeof luandaDeliveryPlaces === "undefined" ? {} : luandaDeliveryPlaces;
  var escape = storefrontPromotions.escape;
  var state = { organization:"", zones:[], request:0, loading:true, saving:false, active:false, slug:"" };
  var editing;
  var editor;

  function element(key) { return document.getElementById("online-delivery-" + key); }

  function tariffType(fee) {
    return fee == null ? "quote" : fee === 0 ? "free" : "fixed";
  }

  function tariffLabel(fee) {
    return fee == null ? "A confirmar" : fee === 0 ? "Grátis" : storefrontPromotions.currency(fee);
  }

  function displayZones(raw) {
    return raw.map(function(row,index) {
      return { index:index, zone:storefrontDeliveryZones({delivery_zones:[row]})[0] };
    }).filter(function(row) { return row.zone; });
  }

  function showStatus(message) {
    element("error").textContent = message || "";
  }

  function renderList(message) {
    var add = element("add");
    var filters = element("filters");
    var link = element("public-link");
    var list = element("zones");
    var zones = displayZones(state.zones);
    add.disabled = state.loading || state.zones.length >= maximum;
    filters.hidden = !zones.length;
    link.hidden = !state.active;
    if (state.active) link.href = getOnlineStorePublicUrl({slug:state.slug});
    else link.removeAttribute("href");

    var query = storefrontDeliverySearchKey(element("search").value).split(" ").filter(Boolean);
    var filter = element("filter").value;
    var matches = zones.filter(function(row) {
      var zone = row.zone;
      var text = storefrontDeliverySearchKey([zone.name,zone.municipality].concat(zone.aliases).join(" "));
      return (filter === "all" || tariffType(zone.fee) === filter) &&
        query.every(function(word) { return text.includes(word); });
    });
    element("notice").textContent = message || (zones.length ?
      matches.length + " de " + zones.length + (zones.length === 1 ? " zona" : " zonas") :
      "Ainda não há zonas. Use Adicionar zona para criar a primeira.");

    list.innerHTML = matches.map(function(row) {
      var zone = row.zone;
      return '<article class="online-delivery-row"><div class="online-delivery-place"><h3>' + escape(zone.name) + '</h3>' +
        (zone.municipality ? '<p>' + escape(zone.municipality) + '</p>' : '') +
        (zone.aliases.length ? '<p>' + escape(zone.aliases.join(", ")) + '</p>' : '') +
        '</div><div class="online-delivery-values"><strong>' + escape(tariffLabel(zone.fee)) + '</strong>' +
        '<small>' + escape(zone.eta || "Prazo a confirmar") + '</small></div>' +
        '<button type="button" class="filter-btn ghost" data-delivery-edit="' + row.index +
        '" aria-label="Editar ' + escape(zone.name) + '">' + storefrontIcons.svg("file-text") + 'Editar</button></article>';
    }).join("");
  }

  function adopt(settings) {
    var zones = settings?.storefront_preferences?.delivery_zones;
    state.zones = Array.isArray(zones) ? zones : [];
    state.active = !!settings?.active;
    state.slug = settings?.slug || "";
  }

  async function load() {
    setup();
    if (!editor) return;
    var organization = getAzulOrganizationId();
    if (!organization) return;
    var request = ++state.request;
    var changed = state.organization !== organization;
    state.organization = organization;
    state.loading = true;
    if (changed) {
      adopt(null);
      element("search").value = "";
      element("filter").value = "all";
      if (editor.open) editor.close();
    }
    renderList("A carregar zonas de entrega…");
    try {
      var result = await supabaseClient.from("online_store_settings").select("active,slug,storefront_preferences")
        .eq("organization_id",organization).maybeSingle();
      if (request !== state.request || organization !== getAzulOrganizationId()) return;
      if (result.error) throw result.error;
      adopt(result.data);
      state.loading = false;
      renderList();
    } catch (error) {
      if (request !== state.request || organization !== getAzulOrganizationId()) return;
      renderList("Não foi possível carregar as tarifas. Clique em Atualizar.");
    }
  }

  function parseFee(text) {
    text = text.trim();
    if (!/^(?:\d{1,10}|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)(?:[.,]\d{1,2})?$/.test(text)) return NaN;
    return Number(text.replace(/[ \u00a0\u202f]/g,"").replace(",","."));
  }

  function selectedFee() {
    var mode = element("mode").value;
    if (mode === "free") return 0;
    if (mode === "quote") return null;
    return parseFee(element("fee").value);
  }

  function fillPlaceChoices(field,places,value,placeholder,customLabel) {
    var choice = element(field + "-choice");
    choice.replaceChildren(
      new Option(placeholder,""),
      ...places.slice().sort(function(a,b) { return a.localeCompare(b,"pt"); }).map(function(place) {
        return new Option(place,place);
      }),
      new Option(customLabel,customPlace)
    );
    choice.value = !value || places.includes(value) ? value : customPlace;
    element(field).value = choice.value === customPlace ? value : "";
    syncManualPlace(field);
  }

  function syncManualPlace(field) {
    var isCustom = element(field + "-choice").value === customPlace;
    element(field + "-manual").hidden = !isCustom || (field === "name" && editing.multiple);
    element(field).required = isCustom;
    return isCustom;
  }

  function placeField(field) {
    var choice = element(field + "-choice");
    return choice.value === customPlace ? element(field) : choice;
  }

  function fillBairroChoices(name) {
    var municipality = element("municipality-choice").value;
    var places = placesByMunicipality[municipality] || [];
    fillPlaceChoices("name",places,name,places.length ? "Selecionar bairro" : "Selecionar ou escrever",
      "Escrever outro bairro ou zona");
  }

  function renderBairroChecklist(selected) {
    var municipality = element("municipality-choice").value;
    var places = placesByMunicipality[municipality] || [];
    var sortedPlaces = places.slice().sort(function(a,b) { return a.localeCompare(b,"pt"); });
    element("multiple-help").textContent = places.length ?
      "Marque os bairros que quer adicionar." : "Selecione um município de Luanda ou escreva os nomes abaixo.";
    element("bairros").replaceChildren(...sortedPlaces.map(function(place) {
      var label = document.createElement("label");
      var checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.value = place;
      checkbox.disabled = editing.existing.has(storefrontDeliverySearchKey(place));
      checkbox.checked = !checkbox.disabled && selected === place;
      label.append(checkbox,place + (checkbox.disabled ? " (já configurado)" : ""));
      return label;
    }));
  }

  function multipleNames() {
    var selected = Array.from(element("bairros").querySelectorAll("input:checked"),function(field) { return field.value; });
    var typed = element("other-bairros").value.split(/\r?\n/).map(function(name) { return name.trim(); }).filter(Boolean);
    var names = new Map();
    selected.concat(typed).forEach(function(name) {
      var key = storefrontDeliverySearchKey(name);
      if (!names.has(key)) names.set(key,name);
    });
    return Array.from(names.values());
  }

  function setMultiple(multiple) {
    editing.multiple = multiple;
    element("multiple-toggle").setAttribute("aria-expanded",String(multiple));
    element("multiple-toggle").textContent = multiple ? "Voltar à seleção individual" : "Selecionar vários bairros";
    element("multiple").hidden = !multiple;
    element("name-single").hidden = multiple;
    element("aliases-field").hidden = multiple;
    syncManualPlace("name");
    if (multiple) renderBairroChecklist(placeField("name").value.trim());
    renderPreview();
  }

  function renderPreview() {
    var mode = element("mode").value;
    element("fee-field").hidden = mode !== "fixed";
    element("fee").disabled = mode !== "fixed";
    var name = placeField("name").value.trim() || "Bairro ou zona";
    var fee = selectedFee();
    var eta = element("eta").value.trim() || "Prazo a confirmar";
    var count = 1;
    if (editing.multiple) {
      var names = multipleNames();
      count = names.length;
      name = count > 1 ? count + " bairros ou zonas" : names[0] || "Bairros ou zonas";
    }
    element("save").textContent = count > 1 ? "Guardar " + count + " zonas" : "Guardar zona";
    var price = Number.isNaN(fee) ? "Tarifa por indicar" : tariffLabel(fee);
    element("preview").textContent = name + " · " + price + (count > 1 ? " por zona" : "") + " · " + eta;
  }

  function open(index) {
    if (state.loading || state.saving || state.organization !== getAzulOrganizationId()) return;
    var row = state.zones[index];
    var zone = row && storefrontDeliveryZones({delivery_zones:[row]})[0];
    if ((!zone && index !== null) || (index === null && state.zones.length >= maximum)) return;
    var existing = new Map();
    displayZones(state.zones).filter(function(item) { return item.index !== index; }).forEach(function(item) {
      [item.zone.name].concat(item.zone.aliases).forEach(function(label) {
        existing.set(storefrontDeliverySearchKey(label),item.zone.name);
      });
    });
    editing = { index:index, organization:state.organization, base:state.zones, existing:existing, multiple:false };
    element("editor-title").textContent = zone ? "Editar zona" : "Adicionar zona";
    fillPlaceChoices("municipality",Object.keys(placesByMunicipality),zone?.municipality || "",
      "Selecionar município", "Escrever outro município");
    fillBairroChoices(zone?.name || "");
    element("fee").value = zone?.fee == null ? "" : String(zone.fee);
    element("mode").value = zone ? tariffType(zone.fee) : "fixed";
    element("eta").value = zone?.eta || "";
    element("aliases").value = (zone?.aliases || []).join("\n");
    element("other-bairros").value = "";
    element("multiple-toggle").hidden = !!zone;
    element("remove").hidden = !zone;
    element("remove").dataset.confirm = "";
    element("remove").textContent = "Remover zona";
    editor.querySelectorAll("[aria-invalid]").forEach(function(field) { field.removeAttribute("aria-invalid"); });
    showStatus("");
    setMultiple(false);
    editor.showModal();
    element("municipality-choice").focus();
  }

  function invalid(field,message) {
    field.setAttribute("aria-invalid","true");
    field.focus();
    showStatus(message);
  }

  function readZones() {
    var nameField = placeField("name");
    var names = editing.multiple ? multipleNames() : [nameField.value.trim()].filter(Boolean);
    var locationField = editing.multiple ? element("multiple") : nameField;
    var municipality = placeField("municipality").value.trim();
    var eta = element("eta").value.trim();
    var aliasField = element("aliases");
    var aliases = editing.multiple ? [] : aliasField.value.split(/\r?\n/).map(function(alias) { return alias.trim(); }).filter(Boolean);
    var fee = selectedFee();
    if (element("municipality-choice").value === customPlace && !municipality) {
      invalid(element("municipality"),"Escreva o nome do município ou deixe a lista sem seleção.");
      return;
    }
    if (!names.length) { invalid(locationField,"Indique pelo menos um bairro ou zona."); return; }
    if (names.some(function(name) { return name.length > 100; })) {
      invalid(editing.multiple ? element("other-bairros") : nameField,"Use até 100 caracteres por bairro ou zona.");
      return;
    }
    if (editing.index === null && editing.base.length + names.length > maximum) {
      var remaining = maximum - editing.base.length;
      invalid(locationField,"Pode adicionar mais " + remaining + (remaining === 1 ? " zona" : " zonas") + " nesta loja.");
      return;
    }
    if (Number.isNaN(fee) || fee > 1000000000) { invalid(element("fee"),"Indique uma tarifa válida em Kz."); return; }
    if (aliases.length > 12 || aliases.some(function(alias) { return alias.length > 80; })) {
      invalid(aliasField,"Use até 12 nomes, com até 80 caracteres cada.");
      return;
    }
    var duplicate = names.concat(aliases).find(function(name) { return editing.existing.has(storefrontDeliverySearchKey(name)); });
    if (duplicate) {
      var duplicateField = editing.multiple ? element("other-bairros") : names.includes(duplicate) ? nameField : aliasField;
      invalid(duplicateField,'O nome "' + duplicate + '" já pertence à zona "' + editing.existing.get(storefrontDeliverySearchKey(duplicate)) + '".');
      return;
    }
    var seen = new Set([storefrontDeliverySearchKey(names[0])]);
    aliases = aliases.filter(function(alias) {
      var key = storefrontDeliverySearchKey(alias);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    return names.map(function(name) {
      return { name:name, fee:fee, ...(eta ? { eta:eta } : {}), ...(municipality ? { municipality:municipality } : {}),
        ...(aliases.length ? { aliases:aliases } : {}) };
    });
  }

  async function save(zones) {
    var pending = editing;
    if (!pending || state.saving || pending.organization !== getAzulOrganizationId()) return;
    var next = pending.base.slice();
    if (pending.index === null) next.push(...zones);
    else if (!zones.length) next.splice(pending.index,1);
    else next[pending.index] = zones[0];
    state.saving = true;
    [element("close"),element("remove"),element("save")].forEach(function(button) { button.disabled = true; });
    showStatus(zones.length > 1 ? "A guardar zonas…" : "A guardar zona…");
    try {
      var result = await supabaseClient.rpc("save_online_delivery_zones",{
        p_org_id:pending.organization,p_zones:next,p_expected_zones:pending.base
      });
      if (result.error) throw result.error;
      if (pending.organization !== getAzulOrganizationId() || pending.organization !== state.organization) return;
      state.request++;
      state.loading = false;
      adopt(result.data);
      if (onlineStoreSettings?.organization_id === pending.organization) {
        onlineStoreSettings.storefront_preferences = result.data.storefront_preferences;
      }
      try {
        localStorage.setItem("azul_online_store_updated",JSON.stringify({
          organization_id:pending.organization,slug:state.slug,delivery_zones_changed:true,at:Date.now()
        }));
      } catch (error) {}
      editor.close();
      var message = !zones.length ? "Zona removida." :
        zones.length === 1 ? "Zona guardada." : zones.length + " zonas guardadas.";
      if (zones.length) {
        message += state.active ? (zones.length === 1 ? " Já disponível na loja." : " Já disponíveis na loja.") :
          " As tarifas aparecem na loja quando esta estiver ativa.";
      }
      renderList(message);
    } catch (error) {
      showStatus(error.message || "Não foi possível guardar a zona.");
    } finally {
      state.saving = false;
      [element("close"),element("remove"),element("save")].forEach(function(button) { button.disabled = false; });
    }
  }

  function setup() {
    if (editor) return;
    editor = element("editor");
    if (!editor) return;
    element("search").addEventListener("input",function() { renderList(); });
    element("filter").addEventListener("change",function() { renderList(); });
    element("add").addEventListener("click",function() { open(null); });
    element("zones").addEventListener("click",function(event) {
      var button = event.target.closest("[data-delivery-edit]");
      if (button) open(Number(button.dataset.deliveryEdit));
    });
    element("close").addEventListener("click",function() { editor.close(); });
    editor.addEventListener("cancel",function(event) { if (state.saving) event.preventDefault(); });
    element("multiple-toggle").addEventListener("click",function() {
      showStatus("");
      setMultiple(!editing.multiple);
    });
    element("municipality-choice").addEventListener("change",function() {
      var name = element("name-choice").value === customPlace ? element("name").value : "";
      fillBairroChoices(name);
      if (editing.multiple) renderBairroChecklist("");
      if (syncManualPlace("municipality")) element("municipality").focus();
      renderPreview();
    });
    element("name-choice").addEventListener("change",function() {
      if (syncManualPlace("name")) element("name").focus();
      renderPreview();
    });
    element("form").addEventListener("input",function(event) {
      event.target.removeAttribute("aria-invalid");
      element("multiple").removeAttribute("aria-invalid");
      showStatus("");
      element("remove").dataset.confirm = "";
      element("remove").textContent = "Remover zona";
      renderPreview();
    });
    element("form").addEventListener("submit",function(event) {
      event.preventDefault();
      var zones = readZones();
      if (zones) save(zones);
    });
    element("remove").addEventListener("click",function(event) {
      var button = event.currentTarget;
      if (button.dataset.confirm === "true") save([]);
      else {
        button.dataset.confirm = "true";
        button.textContent = "Confirmar remoção";
        showStatus("A tarifa deixará de estar disponível para novas encomendas.");
      }
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded",setup);
  else setup();
  return { load:load };
}());
