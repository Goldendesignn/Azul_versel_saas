const sharp = require("sharp");
const { SUPABASE_URL, SUPABASE_ANON_KEY } = require("../JS/supabase.js");

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

module.exports = async function inventoryProductImage(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).end();
  }
  const authorization = req.headers.authorization;
  if (!/^Bearer [\w.-]{30,4096}$/.test(authorization || "")) return res.status(401).end();

  const query = new URL(req.url, "http://localhost").searchParams;
  const org = query.get("org");
  const product = query.get("product");
  const media = query.get("media");
  if (query.size !== (media === null ? 2 : 3) || !uuid.test(org) || !uuid.test(product)
    || (media !== null && !uuid.test(media))) return res.status(400).end();

  const filters = new URLSearchParams({
    select: media ? "media_url" : "photo", organization_id: "eq." + org, id: "eq." + (media || product)
  });
  if (media) {
    filters.set("product_id", "eq." + product);
    filters.set("media_type", "eq.image");
  }
  let source;
  try {
    // Forward the signed-in user's identity so products RLS checks the original photo.
    const table = media ? "online_product_media" : "products";
    const response = await fetch(SUPABASE_URL + "/rest/v1/" + table + "?" + filters, {
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: authorization },
      signal: AbortSignal.timeout(9000)
    });
    if (response.status === 401 || response.status === 403) return res.status(response.status).end();
    if (!response.ok) return res.status(502).end();
    const rows = await response.json();
    source = media ? rows[0]?.media_url : rows[0]?.photo;
  } catch (error) {
    return res.status(502).end();
  }
  if (!source) return res.status(404).end();
  const prefix = /^data:image\/(?:jpeg|png|webp|avif|gif|bmp);base64,/i.exec(source);
  if (!prefix || source.length > 12000000) return res.status(422).end();

  try {
    const image = await sharp(Buffer.from(source.slice(prefix[0].length), "base64"), { limitInputPixels: 40000000 })
      .autoOrient()
      .resize(256, 256, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 72 })
      .toBuffer();
    res.setHeader("Content-Type", "image/webp");
    res.setHeader("X-Content-Type-Options", "nosniff");
    return res.status(200).end(image);
  } catch (error) {
    return res.status(422).end();
  }
};
