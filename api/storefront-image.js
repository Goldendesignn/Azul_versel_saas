const sharp = require("sharp");
const { SUPABASE_URL, SUPABASE_ANON_KEY } = require("../JS/supabase.js");

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const version = /^[0-9a-f]{32}$/;
const storageFile = /^[a-z0-9][a-z0-9_.-]{0,160}$/i;
const storageImageTypes = /^image\/(?:jpeg|png|webp|avif|gif)(?:;|$)/i;
const maxStorageImageBytes = 8_000_000;
const variants = {
  thumb: [144, 72],
  card_small: [288, 72],
  card: [416, 76],
  main: [640, 81],
  large: [960, 83]
};

async function readStorageImage(org, product, file) {
  const path = "/storage/v1/object/public/online-store-assets/" + org + "/products/" + product + "/" + file;
  const response = await fetch(new URL(path, SUPABASE_URL), {
    redirect: "error",
    signal: AbortSignal.timeout(8000)
  });
  if (response.status === 404) return { status: 404 };
  if (!response.ok) return { status: 502 };
  if (!storageImageTypes.test(response.headers.get("content-type") || "")
    || Number(response.headers.get("content-length")) > maxStorageImageBytes || !response.body) {
    await response.body?.cancel();
    return { status: 422 };
  }

  const reader = response.body.getReader();
  const chunks = [];
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return { input: Buffer.concat(chunks, bytes) };
    bytes += value.length;
    if (bytes > maxStorageImageBytes) {
      await reader.cancel();
      return { status: 422 };
    }
    chunks.push(value);
  }
}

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
  const file = query.get("storage");
  const isMeta = size === "meta";
  const isProduct = kind === "photo" || kind === "media";
  const expectedParams = 3 + Number(isProduct) + Number(size !== null);
  if (file !== null ? (!isMeta || query.size !== 4 || !uuid.test(org) || !uuid.test(product) || !storageFile.test(file))
    : (!uuid.test(org) || !version.test(digest)
    || (isProduct ? !uuid.test(product) : (product !== null || (kind !== "logo" && kind !== "hero")))
    || (size !== null && (isMeta ? !isProduct : (kind === "logo" || !Object.hasOwn(variants, size))))
    || query.size !== expectedParams)) {
    return res.status(400).end();
  }

  let input;
  try {
    if (file !== null) {
      const result = await readStorageImage(org, product, file);
      if (result.status) return res.status(result.status).end();
      input = result.input;
    } else {
      const response = await fetch(SUPABASE_URL + "/rest/v1/rpc/get_storefront_image", {
        method: "POST",
        headers: { apikey: SUPABASE_ANON_KEY, "Content-Type": "application/json" },
        body: JSON.stringify({ p_org_id: org, p_kind: kind, p_version: digest, p_product_id: product }),
        signal: AbortSignal.timeout(8000)
      });
      if (!response.ok) return res.status(502).end();
      const source = await response.json();
      if (typeof source !== "string") return res.status(404).end();
      const prefix = /^data:image\/(?:jpeg|png|webp|avif);base64,/i.exec(source);
      if (!prefix || source.length > 12000000) return res.status(422).end();
      input = Buffer.from(source.slice(prefix[0].length), "base64");
    }
  } catch (error) {
    return res.status(502).end();
  }

  let image;
  try {
    const rendered = sharp(input, { limitInputPixels: 40000000 }).autoOrient();
    if (isMeta) {
      const { format } = await rendered.metadata();
      if (!["jpeg", "png", "webp", "heif", "gif"].includes(format)) return res.status(422).end();
      image = await rendered
        .resize(1024, 1024, { fit: "contain", background: "#ffffff" })
        .flatten({ background: "#ffffff" })
        .jpeg({ quality: 86 }).toBuffer();
    } else {
      const [edge, quality] = kind === "logo" ? [128, 82] : variants[size || (kind === "hero" ? "large" : "main")];
      image = await rendered.resize(edge, edge, { fit: "inside", withoutEnlargement: true }).webp({ quality }).toBuffer();
    }
  } catch (error) {
    return res.status(422).end();
  }

  res.setHeader("Content-Type", isMeta ? "image/jpeg" : "image/webp");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "public, max-age=86400, immutable");
  res.setHeader("Vercel-CDN-Cache-Control", "public, max-age=604800");
  res.setHeader("Content-Length", image.length);
  return req.method === "HEAD" ? res.status(200).end() : res.status(200).end(image);
};
