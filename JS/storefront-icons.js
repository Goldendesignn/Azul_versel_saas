/* Lucide symbols used by the storefront and campaign editor. */
var storefrontIcons = (function() {
  var names = Object.freeze({
    "arrow-left": "Voltar",
    "arrow-right": "Seta à direita",
    "arrow-up-right": "Seta diagonal",
    "badge-percent": "Selo de desconto",
    "ban": "Cancelado",
    "calendar-days": "Calendário",
    "check": "Confirmação",
    "chevron-down": "Abrir opções",
    "chevron-left": "Anterior",
    "chevron-right": "Seguinte",
    "circle-check": "Concluído",
    "circle-help": "Ajuda",
    "clipboard-list": "Lista de pedidos",
    "clock": "Relógio",
    "copy": "Copiar",
    "credit-card": "Cartão",
    "file-text": "Detalhes",
    "flame": "Destaque",
    "gift": "Presente",
    "hand-coins": "Pagamento na entrega",
    "heart": "Coração",
    "image": "Imagem",
    "info": "Informações",
    "layout-grid": "Categorias",
    "map-pin": "Localização",
    "message-circle": "Mensagem",
    "minus": "Diminuir",
    "package": "Encomenda",
    "package-check": "Encomenda entregue",
    "percent": "Percentagem",
    "plus": "Adicionar",
    "refresh-cw": "Atualizar",
    "ruler": "Guia de tamanhos",
    "search": "Pesquisar",
    "shield-check": "Proteção",
    "shopping-bag": "Saco de compras",
    "shopping-cart": "Carrinho",
    "sparkles": "Novidade",
    "star": "Estrela",
    "store": "Loja",
    "tag": "Etiqueta",
    "ticket": "Cupão",
    "timer": "Contagem decrescente",
    "trash-2": "Remover",
    "truck": "Entrega",
    "x": "Fechar",
    "zap": "Relâmpago",
    "zoom-in": "Ampliar imagem"
  });
  function has(name) { return typeof name === "string" && Object.hasOwn(names, name); }
  function href(name) { return "/Assets/storefront-icons.svg#" + name; }
  function svg(name) {
    if (!has(name)) return "";
    return '<svg class="storefront-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><use href="' + href(name) + '"></use></svg>';
  }
  return { names:names, has:has, href:href, svg:svg };
}());
