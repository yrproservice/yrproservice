const PREVIEW_MEDIA_HOST = "pub-64b2b23602564b2ca2ced6d0fa39041f.r2.dev";

export function sanitizeCmsPublicMediaUrls(value) {
  if (typeof value === "string") {
    let url;
    try {
      url = new URL(value);
    } catch {
      return value;
    }
    if (url.hostname === PREVIEW_MEDIA_HOST) return "";
    return value;
  }

  if (Array.isArray(value)) return value.map(sanitizeCmsPublicMediaUrls);
  if (!value || typeof value !== "object") return value;

  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, sanitizeCmsPublicMediaUrls(item)]),
  );
}
