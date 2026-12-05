const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};
const graphBase = "https://graph.facebook.com/v25.0";
const maxPages = 20;

type Status = { store_exists: boolean };
type Credential = {
  account_id: string;
  currency: string;
  version: string;
  token: string;
  started_at: string;
};
type Insight = {
  campaign_id?: string;
  campaign_name?: string;
  ad_id?: string;
  ad_name?: string;
  spend?: string;
  impressions?: string;
  clicks?: string;
  inline_link_clicks?: string;
  account_currency?: string;
};
type InsightsPage = { data?: Insight[]; paging?: { next?: string; cursors?: { after?: string } } };

class RequestError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

function reply(body: Record<string, unknown>, status = 200) {
  return Response.json(body, { status, headers: cors });
}

function dateValue(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return NaN;
  const time = Date.parse(value + "T00:00:00Z");
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? time : NaN;
}

async function graph<T>(path: string, params: Record<string, string>, token: string, signal: AbortSignal): Promise<T> {
  const url = new URL(graphBase + path);
  url.search = new URLSearchParams(params).toString();
  const response = await fetch(url, {
    headers: { Authorization: "Bearer " + token },
    redirect: "error",
    signal,
  });
  const body = await response.json().catch(() => null);
  if (response.ok && body && !body.error) return body as T;
  const code = Number(body?.error?.code);
  if (response.status === 429 || [4, 17, 32, 613, 80004].includes(code)) {
    throw new RequestError(429, "meta_limit", "A Meta limitou as consultas. Tente novamente mais tarde.");
  }
  if ([10, 190, 200, 294].includes(code) || response.status === 401 || response.status === 403) {
    throw new RequestError(400, "meta_access", "A Meta recusou o acesso. Confirme a conta, a validade do token e a permissão ads_read.");
  }
  if (response.status === 400) {
    throw new RequestError(400, "meta_request", "A Meta recusou a consulta. Confirme o ID da conta, o acesso do token e o período selecionado.");
  }
  throw new RequestError(502, "meta_unavailable", "A Meta está indisponível. Tente novamente.");
}

async function getInsights(credential: Credential, from: string, to: string, level: "campaign" | "ad") {
  const results = new Map<string, object>();
  const fields = ["campaign_id", "campaign_name", "account_currency", "spend", "impressions", "clicks", "inline_link_clicks"];
  if (level === "ad") fields.push("ad_id", "ad_name");
  const params = {
    fields: fields.join(","),
    level,
    time_range: JSON.stringify({ since: from, until: to }),
    limit: "100",
  };
  const signal = AbortSignal.timeout(35000);
  let after = "";

  for (let page = 0; page < maxPages; page++) {
    const data = await graph<InsightsPage>(
      "/act_" + credential.account_id + "/insights",
      after ? { ...params, after } : params, credential.token, signal,
    );
    if (!Array.isArray(data.data)) break;
    for (const row of data.data) {
      const id = level === "ad" ? row.ad_id : row.campaign_id;
      const spend = Number(row.spend ?? 0);
      const counts = [row.impressions, row.clicks, row.inline_link_clicks].map((value) => Number(value ?? 0));
      if (row.account_currency !== credential.currency) {
        throw new RequestError(409, "currency_changed", "A moeda da conta Meta mudou. Volte a ligar a conta.");
      }
      if (!id || !/^\d{1,32}$/.test(id) || !/^\d{1,32}$/.test(row.campaign_id ?? "") ||
          results.has(id) || !Number.isFinite(spend) || spend < 0 ||
          !counts.every((value) => Number.isSafeInteger(value) && value >= 0)) {
        throw new RequestError(502, "invalid_report", "A Meta devolveu um relatório inválido. Tente novamente.");
      }
      const campaignName = String(row.campaign_name ?? "").slice(0, 255);
      results.set(id, {
        ...(level === "ad" ? { ad_id: id, campaign_name: campaignName } : {}),
        campaign_id: row.campaign_id, name: level === "ad" ? String(row.ad_name ?? "").slice(0, 255) : campaignName, spend,
        impressions: counts[0], clicks: counts[1], link_clicks: counts[2],
      });
    }
    if (!data.paging?.next) return [...results.values()];
    const cursor = data.paging.cursors?.after;
    if (!cursor || cursor === after) break;
    after = cursor;
  }
  throw new RequestError(422, "report_incomplete", "A Meta não devolveu o relatório completo. Experimente um período mais curto.");
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (request.method !== "POST") return reply({ error: "Método inválido." }, 405);

  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return reply({ error: "Inicie sessão no Azul." }, 401);
  const baseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!baseUrl || !anonKey || !serviceKey) return reply({ error: "Integração temporariamente indisponível." }, 503);

  async function rpc<T>(name: string, body: Record<string, unknown>, asUser = false): Promise<T> {
    const response = await fetch(baseUrl + "/rest/v1/rpc/" + name, {
      method: "POST",
      headers: {
        apikey: asUser ? anonKey! : serviceKey!,
        Authorization: asUser ? authorization! : "Bearer " + serviceKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) {
      if (asUser && response.status === 401) throw new RequestError(401, "login", "Inicie sessão no Azul.");
      if (asUser && response.status === 403) throw new RequestError(403, "owner", "Apenas o proprietário pode ligar a conta Meta.");
      throw new RequestError(502, "database", "Não foi possível guardar ou ler a ligação Meta. Tente novamente.");
    }
    const raw = await response.text();
    return (raw ? JSON.parse(raw) : null) as T;
  }

  try {
    const body = await request.json().catch(() => null);
    const { action, organization, from, to } = body ?? {};
    if (!["connect", "disconnect", "sync"].includes(action) ||
        typeof organization !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(organization)) {
      throw new RequestError(400, "input", "Pedido inválido.");
    }
    const days = (dateValue(to) - dateValue(from)) / 86400000;
    if (!(days >= 0 && days <= 365)) {
      throw new RequestError(400, "period", "Selecione um período válido de até 366 dias.");
    }
    const org = { p_org_id: organization };
    const reportArgs = { ...org, p_from: from, p_to: to };
    const state = await rpc<Status>("get_online_meta_ads_report", reportArgs, true);
    if (!state.store_exists) throw new RequestError(400, "store", "Guarde a loja antes de ligar a conta Meta.");

    if (action === "disconnect") {
      await rpc("set_online_meta_ads_connection", {
        ...org, p_account_id: null, p_account_name: null, p_currency: null, p_timezone_name: null, p_token: null,
      });
      return reply({ ok: true });
    }

    if (action === "connect") {
      const id = typeof body.account === "string" ? body.account.trim().replace(/^act_/i, "") : "";
      const token = typeof body.token === "string" ? body.token.trim() : "";
      if (!/^\d{5,32}$/.test(id) || !/^[A-Za-z0-9._|~-]{20,4096}$/.test(token)) {
        throw new RequestError(400, "credential", "Introduza o ID da conta publicitária e um token da API de Marketing válido.");
      }
      const signal = AbortSignal.timeout(18000);
      const path = "/act_" + id;
      const account = await graph<{ account_id?: string; name?: string; currency?: string; timezone_name?: string }>(
        path, { fields: "account_id,name,currency,timezone_name" }, token, signal,
      );
      if (account.account_id !== id || !/^[A-Z]{3}$/.test(account.currency ?? "")) {
        throw new RequestError(502, "invalid_account", "Não foi possível verificar a conta publicitária e a sua moeda.");
      }
      const check = await graph<InsightsPage>(path + "/insights", {
        fields: "campaign_id", level: "campaign", date_preset: "last_7d", limit: "1",
      }, token, signal);
      if (!Array.isArray(check.data)) throw new RequestError(502, "invalid_report", "Não foi possível verificar o acesso ao relatório da Meta.");
      await rpc("get_online_meta_ads_report", reportArgs, true);
      await rpc("set_online_meta_ads_connection", {
        ...org, p_account_id: id, p_account_name: String(account.name ?? "").slice(0, 255),
        p_currency: account.currency, p_timezone_name: String(account.timezone_name ?? "").slice(0, 80), p_token: token,
      });
      return reply({ ok: true });
    }

    const credential = await rpc<Credential | null>("get_online_meta_ads_credential", org);
    if (!credential) throw new RequestError(409, "no_account", "Ligue primeiro a conta publicitária Meta.");
    const [campaigns, adReport] = await Promise.all([
      getInsights(credential, from, to, "campaign"),
      getInsights(credential, from, to, "ad").then(
        (ads) => ({ ads, message: null }),
        (error: unknown) => ({ ads: null, message: error instanceof RequestError ? error.message :
          "Não foi possível importar os anúncios individuais. Experimente um período mais curto." }),
      ),
    ]);
    await rpc("get_online_meta_ads_report", reportArgs, true);
    const saved = await rpc<boolean>("save_online_meta_ads_report", {
      ...reportArgs, p_version: credential.version, p_started_at: credential.started_at, p_campaigns: campaigns, p_ads: adReport.ads,
    });
    if (!saved) throw new RequestError(409, "report_changed", "A ligação ou o relatório foi atualizado. Volte a aplicar o período.");
    return reply({ ok: true, ad_sync_error: adReport.message });
  } catch (error) {
    if (error instanceof RequestError) return reply({ error: error.message, code: error.code }, error.status);
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
      return reply({ error: "A consulta demorou demasiado. Tente novamente ou escolha um período mais curto.", code: "timeout" }, 504);
    }
    return reply({ error: "A ligação não respondeu. Tente novamente.", code: "connection" }, 502);
  }
});
