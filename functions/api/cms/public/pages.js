import { sanitizeCmsPublicMediaUrls } from "../../../_utils/cms-public-media-sanitization.js";

function publicJson(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=60, stale-while-revalidate=300",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function sanitizePageRow(row) {
  const parsedContent = JSON.parse(row.content_json);
  const content = sanitizeCmsPublicMediaUrls(parsedContent);
  const originalContent = JSON.stringify(parsedContent);
  const sanitizedContent = JSON.stringify(content);

  return {
    ...row,
    content_json: originalContent === sanitizedContent ? row.content_json : sanitizedContent,
    content,
  };
}

export async function onRequestGet({ request, env }) {
  if (!env.DB) return publicJson({ error: "CMS content is not available." }, 503);
  const url = new URL(request.url);
  const pageKey = (url.searchParams.get("key") || "").trim().slice(0, 60);
  const pageRoute = (url.searchParams.get("route") || "").trim().slice(0, 160);
  try {
    if (pageRoute) {
      const row = await env.DB.prepare(`
        SELECT p.page_key, v.title, v.route, v.version_number, v.content_json
        FROM cms_pages p
        JOIN cms_page_versions v ON v.id = p.published_version_id
        WHERE v.route = ? AND v.state = 'published'
        LIMIT 1
      `).bind(pageRoute).first();
      if (!row) return publicJson({ error: "Published page not found." }, 404);
      return publicJson({ ok: true, page: sanitizePageRow(row) });
    }
    if (pageKey) {
      const row = await env.DB.prepare(`
        SELECT p.page_key, v.title, v.route, v.version_number, v.content_json
        FROM cms_pages p
        JOIN cms_page_versions v ON v.id = p.published_version_id
        WHERE p.page_key = ? AND v.state = 'published'
        LIMIT 1
      `).bind(pageKey).first();
      if (!row) return publicJson({ error: "Published page not found." }, 404);
      return publicJson({ ok: true, page: sanitizePageRow(row) });
    }
    const result = await env.DB.prepare(`
      SELECT p.page_key, v.title, v.route, v.version_number, v.content_json
      FROM cms_pages p
      JOIN cms_page_versions v ON v.id = p.published_version_id
      WHERE v.state = 'published'
      ORDER BY v.title COLLATE NOCASE
    `).all();
    return publicJson({ ok: true, pages: (result.results || []).map((row) => ({
      pageKey: row.page_key, title: row.title, route: row.route,
      version: row.version_number, content: sanitizeCmsPublicMediaUrls(JSON.parse(row.content_json))
    })) });
  } catch (error) {
    console.error("Public CMS page read failed", error);
    return publicJson({ error: "Unable to load published page content." }, 500);
  }
}
