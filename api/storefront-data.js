const { SUPABASE_URL, SUPABASE_ANON_KEY } = require("../JS/supabase.js");
const { storefrontVariations, storefrontCatalogueMainMedia, storefrontProductMediaRows } = require("../JS/storefront.js");

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const publicStoreAssets = new URL("/storage/v1/object/public/online-store-assets/", SUPABASE_URL).href;

module.exports = async function storefrontData(req, res) {
  res.setHeader("Cache-Control", "no-store");
  // Read-only POST lets clients with an older service worker bypass its stale GET cache.
  if (req.method !== "GET" && req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).end();
  }

  const query = new URL(req.url, "http://localhost").searchParams;
  const org = query.get("org");
  const slug = query.get("loja");
  const product = query.get("produto");
  const limit = query.get("limit");
  const fresh = query.get("fresh");
  if (query.size !== (fresh === null ? 2 : 3) || (org === null) === (slug === null)
    || (fresh !== null && (fresh !== "1" || product === null))
    || (org !== null && !uuid.test(org))
    || (slug !== null && !/^[a-z0-9_-]{1,100}$/.test(slug))
    || (product === null ? !["2", "4"].includes(limit) : !uuid.test(product))) {
    return res.status(400).end();
  }

  const args = { p_org_id: org, p_slug: slug };
  if (product) args.p_product_id = product;
  else args.p_limit = Number(limit);

  const rpc = product ? "get_storefront_page" : "get_storefront_catalogue";
  let data;
  try {
    const response = await fetch(SUPABASE_URL + "/rest/v1/rpc/" + rpc, {
      method: "POST",
      headers: { apikey: SUPABASE_ANON_KEY, "Content-Type": "application/json" },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(5000)
    });
    if (!response.ok) return res.status(502).end();
    data = await response.json();
    if (typeof data?.ok !== "boolean") return res.status(502).end();
  } catch (error) {
    return res.status(502).end();
  }

  const item = product && data.products?.find(row => row.id === product);
  const lead = product ? item : data.products?.[0];
  if (lead) {
    const media = product ? storefrontProductMediaRows(lead)[0] : storefrontCatalogueMainMedia(lead);
    const image = media?.type === "video" ? "" : (media?.url || lead.photo || "");
    if (typeof image === "string" &&
        (/^\/api\/storefront-image\?[\x21-\x7e]{1,300}$/.test(image) ||
         (image.startsWith(publicStoreAssets) && /^[\x21-\x7e]{1,600}$/.test(image)))) {
      res.setHeader("X-Azul-Lead-Image", image);
    }
  }
  if (req.method === "GET" && data.ok && fresh === null && (!product || storefrontVariations(item).length)) {
    res.setHeader("Cache-Control", "public, max-age=0, must-revalidate");
    res.setHeader("Vercel-CDN-Cache-Control", "public, max-age=15");
  }
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  return res.status(200).end(JSON.stringify(data));
};
