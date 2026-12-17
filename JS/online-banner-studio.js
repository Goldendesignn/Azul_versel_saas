var onlineBannerStudio = (function() {
  var promo = storefrontPromotions;
  var esc = promo.escape;
  var editor;
  var root;
  var badgeRoot;
  var badgeDrafts = [];
  var badgeIndex = 0;
  var lastBadgeOptions = "";
  var lastPreview = "";
  var lastBadgePreview = "";
  var previewEnd = 0;
  var opening = 0;
  var uploads = 0;
  var interval;
  var view = "mobile";
  var iconTarget = "ctaIcon";
  var desktopWidth = 1000;
  var panels = ["rules","design","badge"];
  var fontOptions = Object.entries(promo.fonts).map(function(row) { return [row[0],row[1][0]]; });
  var weightOptions = [[400,"Regular"],[500,"Médio"],[600,"Seminegrito"],[700,"Negrito"],[800,"Extra negrito"],[900,"Pesado"]];
  var placements = {
    "Topo da loja":["header-announcement"],
    "Catálogo":["shop-top","shop-hero","shop-catalog","shop-grid","shop-end"],
    "Ficha do produto":["product-top","product-price","product-buy","product-end"],
    "Finalização":["cart-top"]
  };
  var palettes = {
    rose:{from:"#fff0dd",to:"#f8acaa",ink:"#381e29",accent:"#9b234e",buttonInk:"#ffffff",gradient:"linear",angle:115},
    night:{from:"#292041",to:"#0c101e",ink:"#fff5df",accent:"#ffcc83",buttonInk:"#2b1732",gradient:"radial",angle:115},
    citrus:{from:"#fff6cc",to:"#ffa863",ink:"#3c2012",accent:"#862d1a",buttonInk:"#ffffff",gradient:"linear",angle:135},
    mint:{from:"#eaf8ef",to:"#a6dbc4",ink:"#0c372b",accent:"#155946",buttonInk:"#ffffff",gradient:"linear",angle:145},
    clean:{from:"#f4f3f2",to:"#ffffff",ink:"#20242c",accent:"#20242c",buttonInk:"#ffffff",gradient:"solid",angle:90}
  };

  function id(name) { return document.getElementById("campaign-" + name); }
  function options(rows) {
    return rows.map(function(row) { return '<option value="' + esc(row[0]) + '">' + esc(row[1]) + '</option>'; }).join("");
  }
  function field(key,label,type,config) {
    var attrs = ' data-banner-field="' + key + '"';
    var control;
    if (type === "select") control = '<select class="form-input"' + attrs + '>' + options(config) + '</select>';
    else if (type === "range") control = '<input type="range"' + attrs + ' min="' + config[0] + '" max="' + config[1] + '"><output></output>';
    else if (type === "color") control = '<input type="color"' + attrs + '>';
    else if (type === "checkbox") control = '<input type="checkbox"' + attrs + '>';
    else control = '<input type="text" class="form-input"' + attrs + ' maxlength="' + config + '">';
    return '<label class="banner-field" data-field-for="' + key + '"><span>' + esc(label) + '</span>' + control + '</label>';
  }
  function typeFields(key,title,max) {
    return '<fieldset class="banner-typography"><legend>' + title + '</legend>' +
      field(key + ".font","Família","select",fontOptions) + field(key + ".size","Tamanho","range",[key === "amount" ? 24 : 12,max]) +
      field(key + ".weight","Peso","select",weightOptions) + '</fieldset>';
  }
  function mediaFields(index) {
    var imageId = index ? "campaign-image-alt" : "campaign-image";
    return '<fieldset class="banner-image-controls"><legend>Imagem ' + (index + 1) + '</legend>' +
      '<label>Endereço HTTPS<input type="text" inputmode="url" class="form-input" id="' + imageId + '" maxlength="500" placeholder="https://"></label>' +
      '<label class="banner-upload">Carregar imagem <input type="file" accept="image/png,image/jpeg,image/webp" data-banner-upload="' + imageId + '"></label>' +
      '<div class="banner-positions">' + field("media."+index+".x","Posição horizontal","range",[0,100]) +
      field("media."+index+".y","Posição vertical","range",[0,100]) +
      field("media."+index+".size","Largura em composição livre","range",[12,72]) + '</div></fieldset>';
  }
  function group(title,body,open) { return '<details' + (open ? ' open' : '') + '><summary>' + title + '</summary><div class="banner-settings-group">' + body + '</div></details>'; }

  function iconFields() {
    var choices = [["none","Sem ícone"]].concat(Object.entries(storefrontIcons.names));
    return '<input type="hidden" data-banner-field="badgeIcon"><input type="hidden" data-banner-field="ctaIcon">' +
      '<div class="banner-preview-tools banner-icon-tools" role="group" aria-label="Aplicar ícone em">' +
        '<button type="button" data-banner-icon-target="badgeIcon" aria-pressed="false">Etiqueta</button>' +
        '<button type="button" data-banner-icon-target="ctaIcon" aria-pressed="true">Botão da oferta</button>' +
      '</div><label>Pesquisar ícones<input type="search" class="form-input" id="campaign-icon-search" maxlength="60"></label>' +
      '<p class="banner-icon-summary" id="campaign-icon-selection" role="status"></p>' +
      '<div class="banner-icon-grid" aria-label="Biblioteca de ícones" role="group">' + choices.map(function(row) {
        return '<button type="button" data-banner-icon="' + esc(row[0]) + '" aria-pressed="false">' +
          storefrontIcons.svg(row[0]) + '<span>' + esc(row[1]) + '</span></button>';
      }).join("") + '</div><p id="campaign-icon-empty" hidden>Nenhum ícone encontrado.</p>';
  }

  function makeForm() {
    var colors = '<div class="banner-palette"><span>Paletas</span><div>' +
      [["rose","Pêssego"],["night","Noite"],["citrus","Cítrica"],["mint","Menta"],["clean","Minimal"]].map(function(row) {
        var p = palettes[row[0]];
        return '<button type="button" data-banner-palette="' + row[0] + '" style="--swatch-a:' + p.from + ';--swatch-b:' + p.to + '"><i aria-hidden="true"></i>' + row[1] + '</button>';
      }).join("") + '</div></div>';
    var place = Object.entries(placements).map(function(entry) {
      return '<fieldset class="banner-slot-list"><legend>' + entry[0] + '</legend>' + entry[1].map(function(key) {
        return '<label><input type="checkbox" name="campaign_banner_slots" value="' + key + '"> ' + promo.slots[key] + '</label>';
      }).join("") + '</fieldset>';
    }).join("");
    root.innerHTML =
      group("Onde aparece na loja", '<p>Escolha uma ou várias posições. Prioridades mais altas aparecem primeiro na mesma posição.</p>' +
        place + field("priority","Prioridade","range",[0,100]),true) +
      '<fieldset id="campaign-announcement-fields" class="banner-settings-group" hidden><legend>Faixa acima do cabeçalho</legend>' +
        field("announcement.showOffer","Incluir nome e condições da campanha","checkbox") +
        field("announcement.showEnd","Mostrar a data de fim, se estiver definida","checkbox") +
        '<label>Mensagens personalizadas<textarea class="form-input" id="campaign-announcement-copy" rows="3" maxlength="482"></textarea></label>' +
        '<small class="online-field-help">Até 3 mensagens, uma por linha. No modo fixo aparece a primeira mensagem, junto dos dados da campanha se os ativar.</small>' +
        field("announcement.mode","Animação","select",[["static","Fixa"],["scroll","Texto a desfilar"],["fade","Alternar com transição suave"]]) +
        field("announcement.speed","Velocidade","select",[["slow","Lenta"],["normal","Normal"],["fast","Rápida"]]) +
        '<small class="online-field-help">A faixa usa as cores Fundo inicial e Texto desta campanha.</small></fieldset>' +
      group("Estilo e cores",colors +
        '<div class="banner-color-grid">' + field("from","Fundo inicial","color") + field("to","Fundo final","color") +
        field("ink","Texto","color") + field("accent","Destaque e botão","color") + field("buttonInk","Texto do botão","color") + '</div>' +
        field("gradient","Fundo","select",[["linear","Degradê linear"],["radial","Degradê radial"],["solid","Cor sólida"]]) +
        field("angle","Ângulo do degradê","range",[0,360]) +
        '<div class="online-campaign-pair">' + field("radius","Cantos","range",[0,32]) + field("height","Altura mínima","range",[120,440]) + '</div>',true) +
      group("Texto, fontes e botão",field("headline","Título na faixa","text",90) + field("badge","Etiqueta (opcional)","text",30) +
        '<label>Mensagem<textarea class="form-input" id="campaign-description" rows="2" maxlength="220"></textarea></label>' +
        field("align","Alinhamento","select",[["start","Esquerda"],["center","Centro"],["end","Direita"]]) +
        typeFields("title","Título",72) + typeFields("amount","Valor da oferta",110) + typeFields("copy","Mensagem e condições",28) +
        '<div class="online-campaign-pair">' + field("cta","Texto do botão","text",34) +
        field("ctaStyle","Apresentação do botão","select",[["solid","Preenchido"],["outline","Contorno"],["text","Link"],["hidden","Oculto"]]) + '</div>') +
      group("Biblioteca de ícones",iconFields()) +
      group("Imagens e composição",field("layout","Posição das imagens","select",[
        ["right","Direita"],["left","Esquerda"],["top","Acima do texto"],["bottom","Abaixo do texto"],["background","Fundo inteiro"],["free","Composição livre"]
      ]) + field("fit","Enquadramento","select",[["contain","Mostrar imagem inteira"],["cover","Preencher a área"]]) +
        field("shade","Sobreposição de cor do fundo","range",[0,85]) +
        '<p id="campaign-drag-hint" hidden>Arraste as imagens na pré-visualização ou ajuste as posições abaixo.</p>' +
        mediaFields(0) + mediaFields(1) +
        '<p id="campaign-banner-upload-status" role="status"></p>') +
      group("Animação e contagem decrescente",field("motion","Movimento da faixa","select",[
        ["none","Sem movimento"],["fade","Aparecer"],["rise","Subir"],["sheen","Reflexo"]
      ]) + field("timer","Quando mostrar o contador","select",[["always","Durante toda a campanha"],["window","Nas últimas horas"],["date","Mostrar só a data"]]) +
        '<label id="campaign-countdown-field">Horas antes do fim<input class="form-input" type="number" id="campaign-countdown" min="1" max="720" value="24"></label>' +
        field("digits","Movimento dos números","select",[["flip","Virar"],["slide","Deslizar"],["fade","Suavizar"],["none","Sem animação"]]));
  }

  function makeBadgeForm() {
    var icons = [["auto","Automático"],["none","Sem ícone"]].concat(Object.entries(storefrontIcons.names));
    badgeRoot.innerHTML =
      '<div class="campaign-badge-toolbar">' +
        '<label id="campaign-badge-select-label">Selo a editar<select class="form-input" id="campaign-badge-select"></select></label>' +
        '<div class="banner-preview-tools">' +
          '<button type="button" data-badge-action="add">Adicionar selo</button>' +
          '<button type="button" data-badge-action="duplicate">Duplicar selo</button>' +
          '<button type="button" data-badge-action="remove">Remover este selo</button>' +
        '</div><small id="campaign-badge-count" class="online-field-help" role="status"></small>' +
      '</div><div class="banner-settings-group" id="campaign-badge-item">' +
      field("cardBadge.visibility","Mostrar o selo","select",[
        ["auto","Automático"],["show","Mostrar também sem faixa"],["hide","Ocultar selo"]
      ]) +
      group("Texto e ícone",
        field("cardBadge.text","Texto do selo","text",80) +
        '<small class="online-field-help">Deixe em branco para usar o nome da campanha.</small>' +
        field("cardBadge.icon","Ícone","select",icons) +
        field("cardBadge.font","Fonte","select",fontOptions) +
        '<div class="online-campaign-pair">' + field("cardBadge.size","Tamanho do texto","range",[10,22]) +
        field("cardBadge.weight","Peso do texto","select",weightOptions) + '</div>',true) +
      group("Cores e contorno",
        field("cardBadge.fill","Fundo","select",[["solid","Cor sólida"],["linear","Degradê"],["transparent","Transparente"]]) +
        '<div class="banner-color-grid">' + field("cardBadge.from","Cor de fundo","color") +
        field("cardBadge.to","Cor final","color") + field("cardBadge.ink","Cor do texto e do ícone","color") +
        field("cardBadge.border","Cor do contorno","color") + '</div>' +
        field("cardBadge.angle","Ângulo do degradê","range",[0,360]) +
        field("cardBadge.borderWidth","Espessura do contorno","range",[0,4]) +
        field("cardBadge.shadow","Mostrar sombra","checkbox")) +
      group("Posição e formato",
        field("cardBadge.x","Horizontal · esquerda a direita","range",[0,100]) +
        field("cardBadge.y","Vertical · topo à base","range",[0,100]) +
        '<div class="online-campaign-pair">' + field("cardBadge.radius","Cantos","range",[0,32]) +
        field("cardBadge.padding","Espaço interior","range",[2,16]) + '</div>',true) +
      group("Animação",field("cardBadge.motion","Movimento","select",[
        ["none","Sem animação"],["fade","Aparecer"],["rise","Subir"],["pulse","Pulsar"]
      ])) +
      '<div class="banner-preview-tools">' +
      '<button type="button" data-badge-action="replay">Repetir animação</button>' +
      '<button type="button" data-badge-action="reset">Repor estilo inicial</button></div></div>';
  }

  function readPath(object,key) { return key.split(".").reduce(function(root,name) { return root[name]; },object); }
  function writePath(object,key,value) {
    var path = key.split(".");
    var last = path.pop();
    var root = path.reduce(function(next,name) { return next[name]; },object);
    root[last] = value;
  }
  function control(key) { return root.querySelector('[data-banner-field="' + key + '"]'); }
  function setFields(section,d) {
    section.querySelectorAll("[data-banner-field]").forEach(function(input) {
      var value = readPath(d,input.dataset.bannerField);
      if (input.type === "checkbox") input.checked = value;
      else input.value = value;
    });
  }
  function readFields(section,d) {
    section.querySelectorAll("[data-banner-field]").forEach(function(input) {
      var current = readPath(d,input.dataset.bannerField);
      writePath(d,input.dataset.bannerField,input.type === "checkbox" ? input.checked :
        typeof current === "number" ? Number(input.value) : input.value);
      if (input.type === "range") input.nextElementSibling.textContent = input.value;
    });
  }

  function chooseBadge(index) {
    badgeIndex = index;
    if (badgeDrafts[index]) setFields(badgeRoot,{cardBadge:badgeDrafts[index]});
    id("badge-select").value = String(index);
  }

  function updateBadgeOptions() {
    var count = badgeDrafts.length;
    var choices = options(badgeDrafts.map(function(badge,index) {
      return [index,"Selo " + (index + 1) + (badge.text.trim() ? " · " + badge.text.trim() : "")];
    }));
    if (lastBadgeOptions !== choices) {
      lastBadgeOptions = choices;
      id("badge-select").innerHTML = choices;
      id("badge-select").value = String(badgeIndex);
    }
    id("badge-select-label").hidden = !count;
    id("badge-item").hidden = !count;
    var status = count + " de " + promo.maxCardBadges + " selos";
    if (id("badge-count").textContent !== status) id("badge-count").textContent = status;
    badgeRoot.querySelector('[data-badge-action="add"]').disabled = count >= promo.maxCardBadges;
    badgeRoot.querySelector('[data-badge-action="duplicate"]').disabled = !count || count >= promo.maxCardBadges;
    badgeRoot.querySelector('[data-badge-action="remove"]').disabled = !count;
  }

  function addBadge(duplicate) {
    var defaults = promo.design({rules:{}}).cardBadges[0];
    var positions = [[0,100],[0,0],[100,100],[100,0],[0,50],[100,50]];
    var position = positions.find(function(coords) {
      return !badgeDrafts.some(function(badge) {
        return Math.abs(badge.x - coords[0]) < 25 && Math.abs(badge.y - coords[1]) < 22;
      });
    }) || positions[badgeDrafts.length];
    var badge = duplicate ? Object.assign({},badgeDrafts[badgeIndex]) : defaults;
    badge.x = position[0];
    badge.y = position[1];
    badgeDrafts.push(badge);
    chooseBadge(badgeDrafts.length - 1);
  }
  function refreshIconChoices() {
    function normalized(value) { return value.trim().normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase(); }
    var query = normalized(id("icon-search").value);
    var chosen = control(iconTarget).value;
    var visible = 0;
    root.querySelectorAll("[data-banner-icon-target]").forEach(function(button) {
      button.setAttribute("aria-pressed",String(button.dataset.bannerIconTarget === iconTarget));
    });
    root.querySelectorAll("[data-banner-icon]").forEach(function(button) {
      button.hidden = !normalized(button.textContent + " " + button.dataset.bannerIcon.replaceAll("-"," ")).includes(query);
      if (!button.hidden) visible++;
      button.setAttribute("aria-pressed",String(button.dataset.bannerIcon === chosen));
    });
    id("icon-selection").textContent = (iconTarget === "badgeIcon" ? "Etiqueta · " : "Botão · ") +
      (storefrontIcons.names[chosen] || "Sem ícone");
    id("icon-empty").hidden = visible > 0;
  }
  function displayPanel(panel) {
    panels.forEach(function(name) {
      editor.querySelector('[data-banner-mode="' + name + '"]').setAttribute("aria-pressed",String(name === panel));
      editor.querySelector('[data-banner-panel="' + name + '"]').hidden = name !== panel;
    });
    editor.dataset.bannerEditorMode = panel;
  }
  function enablePreviewDrag(onInput) {
    var stage = id("banner-stage");
    var gesture;
    stage.addEventListener("pointerdown",function(event) {
      var picture = event.target.closest('[data-offer-layout="free"] img');
      if (!picture || !event.isPrimary || event.button !== 0) return;
      var client = picture.closest(".storefront-offer-banner").getBoundingClientRect();
      var index = picture.dataset.offerImageIndex;
      var horizontal = control("media." + index + ".x");
      var vertical = control("media." + index + ".y");
      gesture = { picture:picture, client:client, horizontal:horizontal, vertical:vertical,
        x:Number(horizontal.value), y:Number(vertical.value), fromX:event.clientX, fromY:event.clientY };
      stage.setPointerCapture(event.pointerId);
      event.preventDefault();
    });
    stage.addEventListener("pointermove",function(event) {
      if (!gesture || !event.isPrimary) return;
      var g = gesture;
      function position(start,change,available) { return Math.round(Math.max(0,Math.min(100,start+change*100/Math.max(1,available)))); }
      var frame = g.picture.getBoundingClientRect();
      g.horizontal.value = position(g.x,event.clientX-g.fromX,g.client.width-frame.width);
      g.vertical.value = position(g.y,event.clientY-g.fromY,g.client.height-frame.height);
      g.horizontal.nextElementSibling.textContent = g.horizontal.value;
      g.vertical.nextElementSibling.textContent = g.vertical.value;
      g.picture.style.setProperty("--media-x",g.horizontal.value+"%");
      g.picture.style.setProperty("--media-y",g.vertical.value+"%");
    });
    ["pointerup","pointercancel","lostpointercapture"].forEach(function(type) {
      stage.addEventListener(type,function() {
        if (!gesture) return;
        gesture = null;
        onInput();
      });
    });
  }
  function sizePreview() {
    var frame = id("banner-window");
    var content = id("preview");
    var scale = frame.clientWidth / desktopWidth;
    var desktop = view === "desktop" && scale > 0;
    frame.style.height = desktop ? Math.ceil(content.offsetHeight * scale) + "px" : "";
    frame.style.setProperty("--preview-scale",desktop ? String(scale) : "1");
  }
  function setup(onInput) {
    editor = id("editor");
    root = id("studio-fields");
    badgeRoot = id("badge-fields");
    makeForm();
    makeBadgeForm();
    editor.querySelector(".banner-editor-nav").addEventListener("click",function(event) {
      if (!event.target.dataset.bannerMode) return;
      displayPanel(event.target.dataset.bannerMode);
      lastBadgePreview = "";
      onInput();
    });
    id("badge-select").addEventListener("change",function(event) {
      chooseBadge(Number(event.target.value));
    });
    badgeRoot.addEventListener("click",function(event) {
      var action = event.target.dataset.badgeAction;
      if (!action) return;
      if ((action === "add" || action === "duplicate") && badgeDrafts.length < promo.maxCardBadges) addBadge(action === "duplicate");
      if (action === "remove") {
        badgeDrafts.splice(badgeIndex,1);
        chooseBadge(Math.max(0,Math.min(badgeIndex,badgeDrafts.length - 1)));
      }
      if (action === "reset") setFields(badgeRoot,{cardBadge:promo.design({rules:{}}).cardBadges[0]});
      lastBadgePreview = "";
      onInput();
      if (action === "add" || action === "duplicate") badgeRoot.querySelector('[data-banner-field="cardBadge.text"]').focus();
      if (action === "remove") (badgeDrafts.length ? id("badge-select") : badgeRoot.querySelector('[data-badge-action="add"]')).focus();
    });
    id("form").addEventListener("invalid",function(event) {
      var panel = event.target.closest("[data-banner-panel]")?.dataset.bannerPanel;
      if (!panel || panel === editor.dataset.bannerEditorMode) return;
      displayPanel(panel);
      onInput();
    },true);
    id("banner-preview-tools").addEventListener("click",function(event) {
      if (event.target.dataset.previewMode) {
        view = event.target.dataset.previewMode;
        id("banner-preview-tools").querySelectorAll("[data-preview-mode]").forEach(function(button) {
          button.setAttribute("aria-pressed",String(button.dataset.previewMode === view));
        });
      } else if (event.target.hasAttribute("data-banner-replay")) storefrontAnnouncement.render(id("announcement-preview"));
      else return;
      lastPreview = "";
      onInput();
    });
    root.addEventListener("click",function(event) {
      var target = event.target.closest("[data-banner-icon-target]");
      if (target) {
        iconTarget = target.dataset.bannerIconTarget;
        refreshIconChoices();
        return;
      }
      var pick = event.target.closest("[data-banner-icon]");
      if (pick) {
        control(iconTarget).value = pick.dataset.bannerIcon;
        refreshIconChoices();
        onInput();
        return;
      }
      var key = event.target.closest("[data-banner-palette]")?.dataset.bannerPalette;
      if (!palettes[key]) return;
      Object.entries(palettes[key]).forEach(function(entry) { control(entry[0]).value = entry[1]; });
      onInput();
    });
    id("icon-search").addEventListener("input",refreshIconChoices);
    root.addEventListener("change",function(event) {
      if (event.target.dataset.bannerUpload) upload(event.target,onInput);
    });
    enablePreviewDrag(onInput);
    var resize = new ResizeObserver(sizePreview);
    resize.observe(id("banner-stage"));
    resize.observe(id("preview"));
    editor.addEventListener("close",function() {
      clearInterval(interval);
      storefrontAnnouncement.render(id("announcement-preview"));
      opening++;
    });
  }

  function load(offer) {
    opening++;
    lastPreview = "";
    lastBadgePreview = "";
    previewEnd = Date.now()+2*3600000+18000;
    var d = promo.design(offer);
    setFields(root,d);
    badgeDrafts = d.cardBadges;
    chooseBadge(0);
    updateBadgeOptions();
    iconTarget = "ctaIcon";
    id("icon-search").value = "";
    refreshIconChoices();
    root.querySelectorAll("[name=campaign_banner_slots]").forEach(function(input) { input.checked = d.slots.includes(input.value); });
    id("announcement-copy").value = d.announcement.messages.join("\n");
    id("description").value = offer.rules.description || "";
    id("image").value = offer.rules.image || "";
    id("image-alt").value = d.secondImage;
    id("countdown").value = offer.rules.countdown > 0 ? offer.rules.countdown : 24;
    id("banner-upload-status").textContent = "";
    displayPanel("rules");
  }

  function read(kind) {
    var d = promo.design({rules:{}});
    readFields(root,d);
    if (badgeDrafts[badgeIndex]) readFields(badgeRoot,{cardBadge:badgeDrafts[badgeIndex]});
    d.cardBadges = badgeDrafts.map(function(badge) { return Object.assign({},badge); });
    d.slots = Array.from(root.querySelectorAll("[name=campaign_banner_slots]:checked"),function(input) { return input.value; })
      .filter(function(slot) { return kind !== "shipping" || !slot.startsWith("product-"); });
    d.announcement.messages = id("announcement-copy").value.split(/\r?\n/).map(function(message) {
      return message.trim();
    }).filter(Boolean);
    d.secondImage = id("image-alt").value.trim();
    return d;
  }

  function paintBadge(offer) {
    var d = offer.rules.design;
    var panel = editor.querySelector('[data-banner-mode="badge"]');
    panel.hidden = !["sale","flash","bundle"].includes(offer.kind);
    if (panel.hidden && editor.dataset.bannerEditorMode === "badge") displayPanel("rules");
    var open = editor.dataset.bannerEditorMode === "badge";
    id("badge-preview").hidden = !open;
    if (!open) return;
    updateBadgeOptions();
    var badge = d.cardBadges[badgeIndex];
    if (badge) {
      badgeRoot.querySelector('[data-field-for="cardBadge.from"]').hidden = badge.fill === "transparent";
      badgeRoot.querySelector('[data-field-for="cardBadge.to"]').hidden = badge.fill !== "linear";
      badgeRoot.querySelector('[data-field-for="cardBadge.angle"]').hidden = badge.fill !== "linear";
    }
    var content = storefrontIcons.svg("image") + promo.cardBadges(offer,true);
    if (lastBadgePreview !== content) {
      lastBadgePreview = content;
      id("badge-example").innerHTML = content;
    }
    id("badge-preview-status").textContent = !badge ? "Adicione um selo para o posicionar no produto." :
      badge.visibility === "hide" ? "O selo selecionado está oculto." :
      badge.visibility === "auto" && !d.slots.some(function(slot) { return slot !== "header-announcement"; })
        ? "O selo selecionado aparece ao abrir o link da campanha." : "";
  }

  function paint(offer) {
    var d = offer.rules.design;
    var active = ["sale","flash","bundle","shipping"].includes(offer.kind);
    var panel = editor.querySelector('[data-banner-mode="design"]');
    panel.hidden = !active;
    if (!active && panel.getAttribute("aria-pressed") === "true") displayPanel("rules");
    paintBadge(offer);
    id("banner-preview").hidden = !active || editor.dataset.bannerEditorMode === "badge";
    var showAnnouncement = active && d.slots.includes("header-announcement");
    id("announcement-fields").hidden = !showAnnouncement;
    control("announcement.speed").disabled = d.announcement.mode === "static";
    promo.renderAnnouncement(id("announcement-preview"),showAnnouncement && !id("banner-preview").hidden ? offer : null,{});
    if (id("banner-preview").hidden) return;
    root.querySelectorAll("[name=campaign_banner_slots]").forEach(function(input) {
      input.disabled = offer.kind === "shipping" && input.value.startsWith("product-");
    });
    root.querySelector('[data-field-for=to]').hidden = d.gradient === "solid";
    root.querySelector('[data-field-for=angle]').hidden = d.gradient !== "linear";
    root.querySelector('[data-field-for=shade]').hidden = d.layout !== "background";
    id("drag-hint").hidden = d.layout !== "free";
    root.querySelectorAll('[data-field-for$=".size"]').forEach(function(label) {
      if (label.dataset.fieldFor.startsWith("media.")) label.hidden = d.layout !== "free";
    });
    id("countdown-field").hidden = d.timer !== "window";
    id("countdown").disabled = d.timer !== "window";
    var slot = d.slots.find(function(key) { return key !== "header-announcement"; });
    var showCard = !!slot || !showAnnouncement;
    var demo = showCard && !offer.ends_at && d.timer !== "date";
    var visual = demo ? Object.assign({},offer,{ends_at:new Date(previewEnd).toISOString()}) : offer;
    var content = showCard ? promo.paintBanner(visual,{preview:true},["product-price","product-buy","cart-top"].includes(slot)) : "";
    if (lastPreview !== content) {
      lastPreview = content;
      id("banner-card-preview").innerHTML = content;
    }
    id("banner-stage").dataset.previewMode = view;
    id("banner-placement-preview").textContent = [showAnnouncement ? promo.slots["header-announcement"] : "",
      slot ? promo.slots[slot] : ""].filter(Boolean).join(" · ") || "Disponível pelo link da campanha";
    id("banner-preview-note").textContent = demo ? "Contador de exemplo. Indique a data de fim para publicar." : "";
    promo.tick(id("preview"),0);
    sizePreview();
  }
  async function upload(input,onInput) {
    var file = input.files[0];
    if (!file) return;
    var status = id("banner-upload-status");
    if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 6*1024*1024) {
      status.textContent = "Escolha uma imagem PNG, JPEG ou WebP de até 6 MB.";
      input.value = "";
      return;
    }
    var org = getAzulOrganizationId();
    if (!org) return;
    var token = opening;
    uploads++;
    input.disabled = true;
    status.textContent = "A otimizar e carregar a imagem…";
    try {
      var blob = await compressOnlineImage(file,1440,1200,.82);
      if (token !== opening || org !== getAzulOrganizationId()) return;
      var extensions = {"image/webp":"webp","image/jpeg":"jpg","image/png":"png"};
      var path = org + "/campaigns/" + crypto.randomUUID() + "." + extensions[blob.type];
      var bucket = supabaseClient.storage.from("online-store-assets");
      var result = await bucket.upload(path,blob,{cacheControl:"31536000",contentType:blob.type,upsert:false});
      if (result.error) throw result.error;
      if (token !== opening || org !== getAzulOrganizationId()) return;
      var url = bucket.getPublicUrl(path).data?.publicUrl;
      if (!promo.image(url)) throw new Error("Não foi possível obter o endereço da imagem.");
      document.getElementById(input.dataset.bannerUpload).value = url;
      status.textContent = "Imagem adicionada.";
      onInput();
    } catch (error) {
      if (token === opening) status.textContent = error.message || "Não foi possível carregar a imagem.";
    } finally {
      uploads--;
      input.disabled = false;
      input.value = "";
    }
  }
  function start() {
    clearInterval(interval);
    interval = setInterval(function() { promo.tick(id("preview"),0); },250);
  }
  return { setup:setup, load:load, read:read, paint:paint, start:start, uploading:function() { return uploads > 0; } };
}());
