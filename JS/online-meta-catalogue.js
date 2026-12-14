window.onlineMetaCatalogue = (function() {
  var module = document.getElementById("online-meta-catalogue-sync");
  var form = document.getElementById("online-meta-catalogue-form");
  var status = document.getElementById("online-meta-catalogue-result");
  var refresh = document.getElementById("online-meta-catalogue-refresh");
  var manage = document.getElementById("online-meta-catalogue-manage");
  var disconnect = document.getElementById("online-meta-catalogue-disconnect");
  var save = form.querySelector('button[type="submit"]');
  var request = 0;
  var connected = false;

  function readSource(value) {
    try {
      var url = new URL(value);
      var ids = /^\/commerce\/(?:catalogs\/)?([0-9]{5,32})\/data_sources\/([0-9]{5,32})(?:\/(?:settings|overview))?\/?$/.exec(url.pathname);
      if (url.origin === "https://business.facebook.com" && !url.username && !url.password && ids) {
        return { catalogue_id:ids[1], feed_id:ids[2] };
      }
    } catch (error) {}
    return null;
  }

  function render(data) {
    var link = data?.feed_id && data?.catalogue_id
      ? "https://business.facebook.com/commerce/" + data.catalogue_id + "/data_sources/" + data.feed_id + "/" : "";
    form.elements.source.value = link;
    form.elements.token.value = "";
    manage.hidden = disconnect.hidden = !link;
    if (link) manage.href = link;
    else manage.removeAttribute("href");
    connected = !!data?.connected;
    refresh.disabled = !connected;
    status.textContent = data?.upload_id ? "Último pedido aceite pela Meta em " + formatOnlineOrderDate(data.requested_at) +
      ". Veja o resultado na fonte de dados." : connected ? "Fonte ligada para atualizações imediatas." :
      link ? "Fonte guardada. Adicione o token para atualizar a partir do Azul." :
      "Ligue a fonte para atualizar quando precisar.";
  }

  async function load() {
    var current = ++request;
    var org = getAzulOrganizationId();
    module.hidden = true;
    if (!org || !document.getElementById("online-meta-catalogue-url").value) return;
    var result = await supabaseClient.rpc("get_online_meta_catalogue", { p_org_id:org });
    if (request !== current || getAzulOrganizationId() !== org || result.error || !result.data?.slug) return;
    render(result.data);
    module.hidden = false;
  }

  async function act(action, args) {
    var org = getAzulOrganizationId();
    var current = ++request;
    refresh.disabled = save.disabled = disconnect.disabled = true;
    status.textContent = action === "sync" ? "A pedir a atualização à Meta…" : "A guardar a ligação…";
    try {
      var result = await supabaseClient.functions.invoke("sync-meta-catalogue", {
        body:Object.assign({ action:action, organization:org },args)
      });
      if (current !== request || getAzulOrganizationId() !== org) return;
      if (result.error) {
        var details = await result.error.context?.json?.().catch(function() { return null; });
        throw new Error(details?.error || "Não foi possível concluir a operação. Tente novamente.");
      }
      if (action === "sync") {
        status.textContent = "Pedido aceite pela Meta. A importação está em processamento. Veja o resultado na fonte de dados.";
      } else {
        await load();
        if (!module.hidden) document.getElementById("online-meta-catalogue-connect").open = false;
      }
    } catch (error) {
      if (current === request && getAzulOrganizationId() === org) status.textContent = error.message;
    } finally {
      save.disabled = disconnect.disabled = false;
      refresh.disabled = !connected;
    }
  }

  form.addEventListener("submit",function(event) {
    event.preventDefault();
    var source = readSource(form.elements.source.value.trim());
    if (!source) {
      status.textContent = "Cole o endereço da página da fonte de dados no Gestor de Comércio.";
      form.elements.source.focus();
      return;
    }
    act("connect",Object.assign(source,{ token:form.elements.token.value.trim() }));
  });
  refresh.addEventListener("click",function() { act("sync"); });
  disconnect.addEventListener("click",function() { act("disconnect"); });
  return { load:load };
}());
