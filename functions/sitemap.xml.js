import { products } from "../src/data/products.js";
import { services } from "../src/data/services.js";

const ORIGIN = "https://yrproservice.org";
const BUILT_IN_ROUTES = ["/", "/products", "/services", "/team", "/contact"];
const PRIVATE_ROUTES = new Set([
  "/cart", "/quote", "/dental-chair-request", "/service-request", "/track-request",
  // Internal CMS acceptance page; never publish it in the public sitemap.
  "/cms-preview-test",
]);
const XML_ESCAPE = (value) => String(value)
  .replace(/&/g, "&amp;")
  .replace(/</g, "&lt;")
  .replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;")
  .replace(/'/g, "&apos;");

function validCmsRoute(route) {
  if (typeof route !== "string" || route.length > 180 ||
      !route.startsWith("/") || route.startsWith("//") ||
      /[?#\\\u0000-\u001f]/.test(route)) return false;
  const normalized = route.replace(/\/$/, "") || "/";
  if (PRIVATE_ROUTES.has(normalized) || normalized.startsWith("/admin") ||
      ["/api", "/assets", "/catalog", "/products", "/services"].some((prefix) =>
        normalized === prefix || normalized.startsWith(prefix + "/")
      )) return false;
  return true;
}

function xmlResponse(urls) {
  const entries = urls.map((url) => `  <url><loc>${XML_ESCAPE(ORIGIN + url)}</loc></url>`).join("\n");
  const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}\n</urlset>\n`;
  return new Response(body, {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=300, stale-while-revalidate=600",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function onRequestGet({ env }) {
  if (!env.DB) {
    return new Response("Published CMS routes are unavailable.", {
      status: 503,
      headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  try {
    const [pageResult, productResult] = await Promise.all([
      env.DB.prepare(`
        SELECT v.route
        FROM cms_pages p
        JOIN cms_page_versions v ON v.id = p.published_version_id
        WHERE v.state = 'published'
      `).all(),
      env.DB.prepare(`
        SELECT p.product_slug, v.product_json
        FROM cms_products p
        JOIN cms_product_versions v ON v.id = p.published_version_id
        WHERE v.state = 'published'
      `).all(),
    ]);

    const archivedProductSlugs = new Set();
    const publishedProductSlugs = new Set();
    for (const row of productResult.results || []) {
      const product = JSON.parse(row.product_json);
      if (product.isArchived) archivedProductSlugs.add(row.product_slug);
      else publishedProductSlugs.add(row.product_slug);
    }

    const routes = new Set(BUILT_IN_ROUTES);
    for (const product of products) {
      if (product?.slug && /^[a-z0-9][a-z0-9-]{1,99}$/.test(product.slug) &&
          !archivedProductSlugs.has(product.slug)) {
        routes.add(`/products/${product.slug}`);
      }
    }
    for (const slug of publishedProductSlugs) {
      if (/^[a-z0-9][a-z0-9-]{1,99}$/.test(slug)) routes.add(`/products/${slug}`);
    }
    for (const service of services) {
      if (service?.slug && /^[a-z0-9][a-z0-9-]{1,99}$/.test(service.slug)) {
        routes.add(`/services/${service.slug}`);
      }
    }
    for (const row of pageResult.results || []) {
      if (validCmsRoute(row.route)) routes.add(row.route);
    }

    return xmlResponse([...routes].sort((a, b) => a === "/" ? -1 : b === "/" ? 1 : a.localeCompare(b)));
  } catch (error) {
    console.error("Sitemap generation failed", error);
    return new Response("Sitemap generation failed.", {
      status: 503,
      headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" },
    });
  }
}
