const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};
const storefrontOrigin = "https://azul-gestao.vercel.app";
const graphOrigin = "https://graph.facebook.com/v27.0/";
const idPattern = /^[0-9]{5,32}$/;
const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

type Store = { slug?: string; feed_id?: string; connected: boolean };
type Claim = { feed_id: string; slug: string; token: string; requested_at: string };
type MetaFeed = { id?: string; schedule?: { url?: string }; update_schedule?: { url?: string } };

function reply(body: object, status = 200) {
  return Response.json(body, { status, headers });
}

class RequestError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function azulFeed(slug: string) {
  const url = new URL("/api/meta-catalogue", storefrontOrigin);
  url.searchParams.set("loja", slug);
  return url;
}

function sameFeed(value: string | undefined, target: URL) {
  try {
    const url = new URL(value ?? "");
    return url.origin === target.origin && url.pathname === target.pathname &&
      url.searchParams.size === 1 && url.searchParams.get("loja") === target.searchParams.get("loja");
  } catch {
    return false;
  }
}

async function graph(path: string, token: string, fields?: string, uploadUrl?: URL) {
  const url = new URL(path, graphOrigin);
  if (fields) url.searchParams.set("fields", fields);
  const response = await fetch(url, {
    method: uploadUrl ? "POST" : "GET",
    body: uploadUrl ? new URLSearchParams({ url: uploadUrl.href, update_only: "true" }) : undefined,
    headers: { Authorization: "Bearer " + token },
    redirect: "error",
    signal: AbortSignal.timeout(12000),
  });
  const result = await response.json().catch(() => null);
  if (response.ok && result && !result.error) return result;
  if (response.status === 429) throw new RequestError(429, "A Meta limitou os pedidos. Tente novamente mais tarde.");
  if ([10, 190, 200, 294].includes(Number(result?.error?.code)) || [401, 403].includes(response.status)) {
    throw new RequestError(400, "A Meta recusou o acesso. Verifique o token e a permissão catalog_management nesta fonte.");
  }
  throw new RequestError(502, "A Meta recusou o pedido. Verifique a fonte no Gestor de Comércio.");
}

async function verifyFeed(id: string, token: string, target: URL) {
  const feed: MetaFeed = await graph(id, token, "id,schedule{url},update_schedule{url}");
  if (feed.id !== id || ![feed.schedule?.url, feed.update_schedule?.url].some((url) => sameFeed(url, target))) {
    throw new RequestError(400, "A fonte Meta deve usar o link do catálogo desta loja Azul.");
  }
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (request.method !== "POST") return reply({ error: "Método inválido." }, 405);
  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return reply({ error: "Inicie sessão no Azul." }, 401);
  const baseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!baseUrl || !anonKey || !serviceKey) return reply({ error: "Integração temporariamente indisponível." }, 503);

  async function rpc<T>(name: string, args: object, asUser = false): Promise<T> {
    const response = await fetch(baseUrl + "/rest/v1/rpc/" + name, {
      method: "POST",
      headers: {
        apikey: asUser ? anonKey! : serviceKey!,
        Authorization: asUser ? authorization! : "Bearer " + serviceKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(8000),
    });
    if (response.status === 401) throw new RequestError(401, "Inicie sessão no Azul.");
    if (response.status === 403) throw new RequestError(403, "Operação disponível para o proprietário da loja.");
    if (!response.ok) throw new RequestError(503, "Não foi possível aceder à ligação. Tente novamente.");
    const result = await response.text();
    return (result ? JSON.parse(result) : null) as T;
  }

  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body.organization !== "string" || !uuidPattern.test(body.organization) ||
      !["connect", "disconnect", "sync"].includes(body.action)) {
      throw new RequestError(400, "Pedido inválido.");
    }
    const org = { p_org_id: body.organization };
    const store = await rpc<Store | null>("get_online_meta_catalogue", org, true);
    if (!store?.slug || !/^[a-z0-9_-]{1,100}$/.test(store.slug)) {
      throw new RequestError(400, "Ative e guarde a loja primeiro.");
    }
    const target = azulFeed(store.slug);
    if (body.action === "connect" || body.action === "disconnect") {
      const disconnect = body.action === "disconnect";
      const catalogue = typeof body.catalogue_id === "string" ? body.catalogue_id : "";
      const feed = typeof body.feed_id === "string" ? body.feed_id : "";
      const token = typeof body.token === "string" ? body.token.trim() : "";
      if (!disconnect && (!idPattern.test(catalogue) || !idPattern.test(feed) ||
        (token && !/^[A-Za-z0-9._|~-]{20,4096}$/.test(token)))) {
        throw new RequestError(400, "Verifique o link da fonte e o token do catálogo.");
      }
      if (!disconnect && token) await verifyFeed(feed, token, target);
      await rpc("set_online_meta_catalogue", {
        ...org, p_catalogue_id: disconnect ? null : catalogue, p_feed_id: disconnect ? null : feed,
        p_token: disconnect ? null : token || null,
      });
      return reply({ ok: true });
    }

    if (!store.connected || !store.feed_id) throw new RequestError(400, "Ligue a fonte Meta com um token do catálogo.");
    const claim = await rpc<Claim | null>("claim_online_meta_catalogue_sync", { ...org, p_feed_id: store.feed_id });
    if (!claim) throw new RequestError(429, "Aguarde 45 segundos entre pedidos de atualização.");
    if (claim.slug !== store.slug) throw new RequestError(409, "O link da loja mudou. Atualize primeiro a fonte na Meta.");
    await verifyFeed(claim.feed_id, claim.token, target);
    target.searchParams.set("fresh", "1");
    const upload = await graph(claim.feed_id + "/uploads", claim.token, undefined, target);
    if (!idPattern.test(upload.id ?? "")) throw new RequestError(502, "A Meta ainda não confirmou o pedido. Consulte a fonte no Gestor de Comércio.");
    await rpc("set_online_meta_catalogue_upload", {
      ...org, p_feed_id: claim.feed_id, p_requested_at: claim.requested_at, p_upload_id: String(upload.id),
    });
    return reply({ ok: true, upload_id: String(upload.id), requested_at: claim.requested_at });
  } catch (error) {
    return error instanceof RequestError ? reply({ error: error.message }, error.status) :
      reply({ error: "Não foi possível comunicar com a Meta. Consulte a fonte antes de tentar novamente." }, 502);
  }
});
