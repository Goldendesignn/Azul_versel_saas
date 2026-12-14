const { SUPABASE_URL, SUPABASE_ANON_KEY } = require("../JS/supabase.js");
const { storefrontCatalogueMainMedia } = require("../JS/storefront.js");
const { unitOffer } = require("../JS/storefront-promotions.js");

const storefrontOrigin = "https://azul-gestao.vercel.app";
const storageOrigin = new URL(SUPABASE_URL).origin;
const slugPattern = /^[a-z0-9_-]{1,100}$/;
const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const pageSize = 16;
const columns = ["id", "title", "description", "availability", "condition", "price", "sale_price", "sale_price_effective_date",
  "link", "image_link", "product_type", "identifier_exists"];

function plainText(value, limit) {
  return Array.from(String(value ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim())
    .slice(0, limit).join("");
}

function csvRow(values) {
  return values.map(value => '"' + value.replace(/"/g, '""') + '"').join(",");
}

function metaImageLink(product, organizationId) {
  const media = storefrontCatalogueMainMedia(product);
  const source = media?.type === "image" ? media.url : product.photo;
  if (typeof source !== "string" || source.length > 2000) return "";

  let image;
  try {
    image = new URL(source, storefrontOrigin);
  } catch {
    return "";
  }
  if (image.username || image.password || image.protocol !== "https:") return "";

  if (image.origin === storefrontOrigin && image.pathname === "/api/storefront-image") {
    if (image.searchParams.get("org") !== organizationId || image.searchParams.get("product") !== product.id
      || !["photo", "media"].includes(image.searchParams.get("kind"))
      || !/^[0-9a-f]{32}$/.test(image.searchParams.get("v"))) return "";
    image.searchParams.set("size", "meta");
    return image.href;
  }

  const folder = "/storage/v1/object/public/online-store-assets/" + organizationId + "/products/" + product.id + "/";
  if (image.origin === storageOrigin && image.pathname.startsWith(folder)) {
    const file = image.pathname.slice(folder.length);
    if (!/^[a-z0-9][a-z0-9_.-]{0,160}$/i.test(file)) return "";
    const derivative = new URL("/api/storefront-image", storefrontOrigin);
    derivative.search = new URLSearchParams({ org: organizationId, product: product.id, storage: file, size: "meta" });
    return derivative.href;
  }

  return /^https:\/\//i.test(source) ? image.href : "";
}

function metaSalePeriod(serverTime, endsAt) {
  const start = Date.parse(serverTime);
  const end = Date.parse(endsAt);
  if (!(end > start) || Math.floor(end / 60000) === Math.floor(start / 60000)) return "";
  const isoMinute = time => new Date(time).toISOString().slice(0, 16) + "+00:00";
  return isoMinute(start) + "/" + isoMinute(end);
}

function metaProductRow(product, store, campaigns) {
  const title = plainText(product.name, 150);
  const price = Number(product.sale_price);
  const image = metaImageLink(product, store.organization_id);
  if (!title || !Number.isFinite(price) || price < 0.01 || !image) return null;
  const listed = Number(product.original_sale_price);
  const regularPrice = Number.isFinite(listed) && listed >= price ? listed : price;
  const campaign = unitOffer(campaigns.offers, product);
  const currentPrice = campaign?.price ?? price;
  const regular = regularPrice.toFixed(2) + " AOA";
  const sale = Number(currentPrice.toFixed(2)) < Number(regularPrice.toFixed(2)) ? currentPrice.toFixed(2) + " AOA" : "";
  const period = sale && campaign ? metaSalePeriod(campaigns.server_time, campaign.offer.ends_at) : "";

  const category = plainText(product.category, 750);
  const storeName = plainText(store.store_name, 150) || "Loja Azul";
  const description = title + ". Consulte a ficha do produto no catálogo de " + storeName + ".";
  const link = new URL("/produto.html", storefrontOrigin);
  link.search = new URLSearchParams({ loja: store.slug, produto: product.id });
  return csvRow([
    product.id, title, description, Number(product.stock_shop) > 0 ? "in stock" : "out of stock",
    // Azul's public catalogue has no verified GTIN, MPN or brand field.
    "new", regular, sale, period, link.href, image, category, "no"
  ]);
}

async function catalogueRpc(name, args, deadline) {
  const response = await fetch(SUPABASE_URL + "/rest/v1/rpc/" + name, {
    method: "POST",
    headers: { apikey: SUPABASE_ANON_KEY, "Content-Type": "application/json" },
    body: JSON.stringify(args),
    signal: AbortSignal.any([deadline, AbortSignal.timeout(5000)])
  });
  if (!response.ok) throw new Error("Storefront data unavailable");
  return response.json();
}

module.exports = async function metaCatalogue(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    return res.status(405).end();
  }
  const query = new URL(req.url, "http://localhost").searchParams;
  const slug = query.get("loja");
  const fresh = query.get("fresh");
  if (query.size !== (fresh === null ? 1 : 2) || (fresh !== null && fresh !== "1")
    || !slugPattern.test(slug || "")) return res.status(400).end();

  const rows = [columns.join(",")];
  const ids = new Set();
  const deadline = AbortSignal.timeout(26000);
  let store;
  let campaigns;
  let expectedProducts;
  let cursor = null;
  let size = Buffer.byteLength(rows[0]) + 2;

  try {
    do {
      const page = await catalogueRpc("get_storefront_catalogue", {
        p_slug: slug, p_limit: pageSize,
        p_after_name: cursor?.name ?? null, p_after_id: cursor?.id ?? null
      }, deadline);
      if (page.ok === false && !store) return res.status(404).end();
      if (page.ok !== true || !Array.isArray(page.products)) return res.status(503).end();
      if (!store) {
        store = page.store;
        if (!store?.active || !uuidPattern.test(store.organization_id) || store.slug !== slug
          || !Array.isArray(page.categories)) return res.status(503).end();
        expectedProducts = page.categories.reduce((count, category) => count + Number(category.count), 0);
        if (!Number.isSafeInteger(expectedProducts) || expectedProducts < 0) return res.status(503).end();
        campaigns = await catalogueRpc("get_storefront_campaigns", { p_org_id: store.organization_id }, deadline);
        if (!Array.isArray(campaigns?.offers)) return res.status(503).end();
      }
      for (const product of page.products) {
        if (!uuidPattern.test(product?.id) || ids.has(product.id)) return res.status(503).end();
        ids.add(product.id);
        const row = metaProductRow(product, store, campaigns);
        if (row === null) continue;
        size += Buffer.byteLength(row) + 2;
        if (size > 4000000) return res.status(503).end();
        rows.push(row);
      }
      cursor = page.next_cursor;
      if (cursor && (typeof cursor.name !== "string" || cursor.id !== page.products.at(-1)?.id
        || page.products.length !== pageSize || ids.size >= expectedProducts)) return res.status(503).end();
    } while (cursor);
  } catch {
    return res.status(503).end();
  }

  // A failed or incomplete snapshot must never replace a successful import in Meta.
  if (ids.size !== expectedProducts) return res.status(503).end();
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (fresh !== "1") {
    res.setHeader("Cache-Control", "public, max-age=0, must-revalidate");
    res.setHeader("Vercel-CDN-Cache-Control", "public, max-age=60");
  }
  res.setHeader("Content-Disposition", 'attachment; filename="meta-catalogue-' + slug + '.csv"');
  res.setHeader("Content-Length", size);
  return req.method === "HEAD" ? res.status(200).end() : res.status(200).end(rows.join("\r\n") + "\r\n");
};
