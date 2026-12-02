const sharp = require("sharp");
const { SUPABASE_URL, SUPABASE_ANON_KEY } = require("../JS/supabase.js");

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const version = /^[0-9a-f]{32}$/;
const variants = {
  thumb: [144, 72],
  card_small: [288, 72],
  card: [416, 76],
  main: [640, 81],
  large: [960, 83]
};

module.exports = async function storefrontImage(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    return res.status(405).end();
  }

  const query = new URL(req.url, "http://localhost").searchParams;
  const org = query.get("org");
  const kind = query.get("kind");
  const product = query.get("product");
  const digest = query.get("v");
  const size = query.get("size");
  const isProduct = kind === "photo" || kind === "media";
  const expectedParams = 3 + Number(isProduct) + Number(size !== null);
  if (!uuid.test(org) || !version.test(digest)
    || (isProduct ? !uuid.test(product) : (product !== null || (kind !== "logo" && kind !== "hero")))
    || (size !== null && (kind === "logo" || !Object.hasOwn(variants, size)))
    || query.size !== expectedParams) {
    return res.status(400).end();
  }

  let source;
  try {
    const response = await fetch(SUPABASE_URL + "/rest/v1/rpc/get_storefront_image", {
      method: "POST",
      headers: { apikey: SUPABASE_ANON_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ p_org_id: org, p_kind: kind, p_version: digest, p_product_id: product }),
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) return res.status(502).end();
    source = await response.json();
  } catch (error) {
    return res.status(502).end();
  }

  if (typeof source !== "string") return res.status(404).end();
  const prefix = /^data:image\/(?:jpeg|png|webp|avif);base64,/i.exec(source);
  if (!prefix || source.length > 12000000) return res.status(422).end();

  const [edge, quality] = kind === "logo" ? [128, 82] : variants[size || (kind === "hero" ? "large" : "main")];
  let image;
  try {
    image = await sharp(Buffer.from(source.slice(prefix[0].length), "base64"), { limitInputPixels: 40000000 })
      .autoOrient()
      .resize(edge, edge, { fit: "inside", withoutEnlargement: true })
      .webp({ quality })
      .toBuffer();
  } catch (error) {
    return res.status(422).end();
  }

  res.setHeader("Content-Type", "image/webp");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "public, max-age=86400, immutable");
  res.setHeader("Vercel-CDN-Cache-Control", "public, max-age=604800");
  res.setHeader("Content-Length", image.length);
  return req.method === "HEAD" ? res.status(200).end() : res.status(200).end(image);
};
