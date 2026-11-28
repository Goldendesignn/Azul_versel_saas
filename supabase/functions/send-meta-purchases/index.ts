type Destination = { pixelId: string; accessToken: string; testEventCode?: string };
type WebEvent = {
  organization_id: string;
  event_id: string;
  lease_id: string;
  pixel_id: string;
  event_name: string;
  event_time: number;
  event_source_url: string;
  user_data: Record<string, unknown>;
  custom_data: Record<string, unknown>;
  test_event_code?: string | null;
  access_token: string;
};

type Job = {
  order_id: string;
  organization_id: string;
  lease_id: string;
  pixel_id: string;
  event_time: number;
  amount: number;
  customer_phone: string;
  fbc: string | null;
  fbp: string | null;
  contents: { id: string; quantity: number; item_price: number }[];
  access_token?: string | null;
  test_event_code?: string | null;
};

function configuration() {
  const data = JSON.parse(Deno.env.get("META_DESTINATIONS") || "{}") as Record<string, Destination>;
  return Object.fromEntries(Object.entries(data).filter(([org, item]) =>
    /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(org) &&
    item && /^[0-9]{5,32}$/.test(item.pixelId) &&
    typeof item.accessToken === "string" && item.accessToken.length > 0
  ));
}

function normalizePhone(phone: string) {
  let digits = phone.replace(/[^0-9]/g, "");
  const international = phone.trim().startsWith("+") || digits.startsWith("00");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (!international && /^[29][0-9]{8}$/.test(digits)) digits = "244" + digits;
  return /^[1-9][0-9]{7,14}$/.test(digits) ? digits : "";
}

async function sha256(value: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function submitPurchase(job: Job, destination: Destination) {
  const phone = normalizePhone(job.customer_phone || "");
  const userData = {
    ...(phone && { ph: [await sha256(phone)] }),
    ...(job.fbc && { fbc: job.fbc }),
    ...(job.fbp && { fbp: job.fbp }),
  };
  if (!Object.keys(userData).length) return { success: false, retry: false, failure: "missing_match_data" };

  return sendGraph(destination, {
    event_name: "Purchase",
    event_time: Number(job.event_time),
    event_id: "azul-paid-" + job.order_id,
    // The courier collects the money in person at the customer's address.
    action_source: "other",
    user_data: userData,
    custom_data: {
      order_id: job.order_id, currency: "AOA", value: Number(job.amount), content_type: "product",
      content_ids: job.contents.map((item) => item.id), contents: job.contents,
      num_items: job.contents.reduce((sum, item) => sum + item.quantity, 0),
    },
  });
}

async function sendGraph(destination: Destination, event: Record<string, unknown>) {
  const response = await fetch("https://graph.facebook.com/v25.0/" + destination.pixelId + "/events", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + destination.accessToken },
    signal: AbortSignal.timeout(10000),
    body: JSON.stringify({ data: [event],
      ...(destination.testEventCode && { test_event_code: destination.testEventCode }) }),
  });
  const result = await response.json().catch(() => ({}));
  if (response.ok && Number(result.events_received) === 1) {
    return { success: true, retry: false, failure: null };
  }
  const graphCode = Number(result.error?.code) || 0;
  const retry = !!result.error?.is_transient || response.status >= 500 ||
    [401, 403, 408, 429].includes(response.status) || [4, 17, 32, 190, 613].includes(graphCode);
  return { success: false, retry, failure: "graph_" + response.status + "_" + graphCode };
}

Deno.serve(async (request) => {
  const secret = Deno.env.get("AZUL_META_JOB_SECRET");
  if (request.method !== "POST" || !secret || secret.length < 32 ||
      request.headers.get("x-azul-meta-job-secret") !== secret) {
    return new Response(null, { status: 404 });
  }

  const baseUrl = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!baseUrl || !key) return Response.json({ error: "missing_database_config" }, { status: 503 });

  async function dbRpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
    const response = await fetch(baseUrl + "/rest/v1/rpc/" + name, {
      method: "POST",
      headers: { apikey: key as string, Authorization: "Bearer " + key, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify(args),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw Object.assign(new Error("database_rpc_" + response.status), { code: error?.code });
    }
    const text = await response.text();
    return (text ? JSON.parse(text) : null) as T;
  }

  try {
    const destinations = configuration();
    const legacyRoutes = Object.fromEntries(Object.entries(destinations).map(([org, dest]) => [org, dest.pixelId]));
    let jobs: Job[];
    try {
      jobs = await dbRpc<Job[]>("claim_configured_meta_purchases", { p_limit: 10, p_legacy_destinations: legacyRoutes });
    } catch (error) {
      if ((error as { code?: string }).code !== "PGRST202") throw error;
      jobs = await dbRpc<Job[]>("claim_meta_purchases", { p_limit: 10, p_destinations: legacyRoutes });
    }
    const counts = { sent: 0, retry: 0, failed: 0, database_errors: 0 };
    await Promise.all(jobs.map(async (job) => {
      let result;
      try {
        const destination = job.access_token
          ? { pixelId: job.pixel_id, accessToken: job.access_token, testEventCode: job.test_event_code || undefined }
          : destinations[job.organization_id];
        result = destination && destination.pixelId === job.pixel_id
          ? await submitPurchase(job, destination)
          : { success: false, retry: true, failure: "missing_destination" };
      } catch (_error) {
        result = { success: false, retry: true, failure: "graph_network_error" };
      }
      try {
        await dbRpc("finish_meta_purchase", {
          p_order_id: job.order_id, p_lease_id: job.lease_id, p_success: result.success,
          p_retry: result.retry, p_failure: result.failure,
        });
        counts[result.success ? "sent" : result.retry ? "retry" : "failed"]++;
      } catch (_error) {
        // The lease expires and the same event_id is used for the next attempt.
        counts.database_errors++;
      }
    }));
    let webEvents: WebEvent[] = [];
    try {
      webEvents = await dbRpc<WebEvent[]>("claim_meta_web_events", { p_limit: 30 });
    } catch (error) {
      if ((error as { code?: string }).code !== "PGRST202") counts.database_errors++;
    }
    const webCounts = { sent: 0, retry: 0, failed: 0 };
    await Promise.all(webEvents.map(async (job) => {
      let result;
      try {
        result = await sendGraph({
          pixelId: job.pixel_id, accessToken: job.access_token, testEventCode: job.test_event_code || undefined,
        }, {
          event_name: job.event_name, event_time: Number(job.event_time), event_id: job.event_id,
          action_source: "website", event_source_url: job.event_source_url,
          user_data: job.user_data, custom_data: job.custom_data,
        });
      } catch (_error) {
        result = { success: false, retry: true, failure: "graph_network_error" };
      }
      try {
        await dbRpc("finish_meta_web_event", {
          p_org_id: job.organization_id, p_event_id: job.event_id, p_lease_id: job.lease_id,
          p_success: result.success, p_retry: result.retry, p_failure: result.failure,
        });
        webCounts[result.success ? "sent" : result.retry ? "retry" : "failed"]++;
      } catch (_error) {
        counts.database_errors++;
      }
    }));
    return Response.json({ ...counts, web: webCounts }, { status: counts.database_errors ? 503 : 200 });
  } catch (_error) {
    return Response.json({ error: "worker_unavailable" }, { status: 503 });
  }
});
