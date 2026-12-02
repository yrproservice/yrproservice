const encoder = new TextEncoder();
const PROTOCOL_VERSION = "yrproservice-rate-limit:v1";
const HEX_PATTERN = /^[0-9a-f]{64}$/;

function assertSecret(secret) {
  if (typeof secret !== "string" || encoder.encode(secret).byteLength < 32) {
    throw new Error("Rate-limit secret is not configured.");
  }
}

function toHex(bytes) {
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function fromHex(value) {
  if (typeof value !== "string" || !HEX_PATTERN.test(value)) return null;
  const bytes = new Uint8Array(value.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(value.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

async function importHmacKey(secret, usages) {
  assertSecret(secret);
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    usages,
  );
}

export function normalizeLimiterEmail(email) {
  return typeof email === "string" ? email.trim().toLowerCase() : "";
}

export async function deriveLimiterIdentifier(secret, endpoint, dimension, value) {
  const normalizedValue = dimension === "email"
    ? normalizeLimiterEmail(value)
    : typeof value === "string"
      ? value.trim()
      : "";
  if (!normalizedValue) throw new Error("Rate-limit identifier is missing.");

  const key = await importHmacKey(secret, ["sign"]);
  const input = `${PROTOCOL_VERSION}:identifier\n${endpoint}\n${dimension}\n${normalizedValue}`;
  const digest = await crypto.subtle.sign("HMAC", key, encoder.encode(input));
  return toHex(digest);
}

export function canonicalRateLimitRequest(fields) {
  return [
    PROTOCOL_VERSION,
    fields.endpoint,
    String(fields.issuedAt),
    fields.requestId,
    fields.emailKey,
    fields.ipKey || "-",
  ].join("\n");
}

export async function signRateLimitRequest(secret, fields) {
  const key = await importHmacKey(secret, ["sign"]);
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(canonicalRateLimitRequest(fields)),
  );
  return toHex(signature);
}

export async function verifyRateLimitRequest(secret, fields, signature) {
  const signatureBytes = fromHex(signature);
  if (!signatureBytes) return false;
  const key = await importHmacKey(secret, ["verify"]);
  return crypto.subtle.verify(
    "HMAC",
    key,
    signatureBytes,
    encoder.encode(canonicalRateLimitRequest(fields)),
  );
}

export async function fingerprintRateLimitRequest(fields) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    encoder.encode(canonicalRateLimitRequest(fields)),
  );
  return toHex(digest);
}
