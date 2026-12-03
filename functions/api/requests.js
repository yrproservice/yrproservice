const ALLOWED_SERVICE_SLUGS = new Set([
  // Eight established service destinations from the original V10 Services page.
  "dental-chair-installation",
  "equipment-installation",
  "compressor-installation",
  "dental-suction-installation",
  "underfloor-piping",
  "preventive-maintenance",
  "equipment-relocation",
  "repair-technical-support",
  // Temporary compatibility for previously saved Preview CMS content using the
  // superseded four-category draft. Remove only after the published CMS record
  // has been inspected and safely reconciled.
  "installation-site-planning",
  "emergency-repair",
  "preventative-maintenance",
  "compliance-safety-audits",
]);

async function readBodyWithinLimit(request, maxBytes) {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let byteLength = 0;
  let raw = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      byteLength += value.byteLength;
      if (byteLength > maxBytes) {
        try { await reader.cancel(); } catch {}
        return null;
      }
      raw += decoder.decode(value, { stream: true });
    }
    return raw + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...extraHeaders,
    },
  });
}

function cleanString(value, maxLength) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, maxLength);
}

function validEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

async function hashValue(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function checkSubmissionRateLimit(db, request, email) {
  const now = Math.floor(Date.now() / 1000);
  const windowStart = now - 60 * 60;
  const ip = request.headers.get("CF-Connecting-IP") || "";
  const ipHash = ip ? await hashValue(ip) : "";
  const emailHash = await hashValue(email.toLowerCase());

  await db.prepare("DELETE FROM request_submission_attempts WHERE created_at < ?").bind(now - 86400).run();

  // Keep the limit check and attempt insertion in one SQLite statement.
  // Separate SELECT/INSERT calls allow concurrent requests to pass the same
  // count before either request records its attempt.
  const insertSql = ipHash
    ? `
      INSERT INTO request_submission_attempts (id, ip_hash, email_hash, created_at)
      SELECT ?, ?, ?, ?
      WHERE
        (SELECT COUNT(*) FROM request_submission_attempts
          WHERE email_hash = ? AND created_at > ?) < 5
        AND
        (SELECT COUNT(*) FROM request_submission_attempts
          WHERE ip_hash = ? AND created_at > ?) < 20
    `
    : `
      INSERT INTO request_submission_attempts (id, ip_hash, email_hash, created_at)
      SELECT ?, NULL, ?, ?
      WHERE
        (SELECT COUNT(*) FROM request_submission_attempts
          WHERE email_hash = ? AND created_at > ?) < 5
    `;
  const statement = db.prepare(insertSql);
  const result = ipHash
    ? await statement.bind(
        crypto.randomUUID(), ipHash, emailHash, now,
        emailHash, windowStart, ipHash, windowStart,
      ).run()
    : await statement.bind(
        crypto.randomUUID(), emailHash, now, emailHash, windowStart,
      ).run();

  return Number(result.meta?.changes) === 1;
}

export async function onRequest({ request, env }) {
  if (request.method !== "POST") {
    return json({ error: "Method not allowed." }, 405);
  }

  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) {
    return json({ error: "Cross-origin request submissions are not allowed." }, 403);
  }
  if ((request.headers.get("Sec-Fetch-Site") || "").toLowerCase() === "cross-site") {
    return json({ error: "Cross-origin request submissions are not allowed." }, 403);
  }

  if (!env.DB) {
    return json(
      {
        error:
          "Request storage is not configured. Please try again later or contact YR Proservice directly.",
      },
      503,
    );
  }

  const contentType = request.headers.get("content-type") || "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return json({ error: "Please submit the form using the website." }, 415);
  }

  let body;
  const contentLength = Number(request.headers.get("content-length") || 0);
  if (contentLength > 20_000) {
    return json({ error: "The submitted form is too large." }, 413);
  }

  try {
    const raw = await readBodyWithinLimit(request, 20_000);
    if (raw === null) {
      return json({ error: "The submitted form is too large." }, 413);
    }
    body = JSON.parse(raw);
  } catch {
    return json(
      {
        error:
          "The submitted form could not be read. Please check the fields and try again.",
      },
      400,
    );
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return json(
      {
        error:
          "The submitted form could not be read. Please check the fields and try again.",
      },
      400,
    );
  }

  const requestType = cleanString(body.requestType, 30);
  if (!["service", "quotation", "dental_chair"].includes(requestType)) {
    return json({ error: "This request type is not supported." }, 400);
  }

  const name = cleanString(body.name, 120);
  const company = cleanString(body.clinic, 160);
  const phone = cleanString(body.phone, 50);
  const email = cleanString(body.email, 254).toLowerCase();
  const serviceSlug = cleanString(body.service, 80);
  const timing = cleanString(body.timing, 160);
  const location = cleanString(body.location, 200);
  const productSelection = cleanString(body.product, 8000);
  const submittedMessage = cleanString(body.message, 5000);
  const message =
    submittedMessage ||
    (requestType === "quotation"
      ? "Quotation request submitted without additional message."
      : "");

  if (
    !name ||
    !email ||
    (requestType === "service" && (!phone || !serviceSlug || !message))
  ) {
    return json({ error: "Please complete all required fields." }, 400);
  }
  if (!validEmail(email))
    return json({ error: "Please enter a valid email address." }, 400);
  if (requestType === "service" && !ALLOWED_SERVICE_SLUGS.has(serviceSlug)) {
    return json({ error: "Please select a valid service." }, 400);
  }
  if (
    (requestType === "dental_chair" && !productSelection) ||
    (requestType === "quotation" && !productSelection && !submittedMessage)
  ) {
    return json(
      {
        error:
          requestType === "dental_chair"
            ? "Please include at least one dental chair selection."
            : "Please include a product selection or describe your quotation requirements.",
      },
      400,
    );
  }

  try {
    const allowed = await checkSubmissionRateLimit(env.DB, request, email);
    if (!allowed) {
      return json({ error: "Too many requests have been submitted. Please wait one hour before trying again." }, 429, { "Retry-After": "3600" });
    }
  } catch (error) {
    console.error("Unable to apply public request rate limit", error);
    return json({ error: "Request submission is temporarily unavailable. Please try again later." }, 503);
  }

  const now = new Date();
  const datePart = now.toISOString().slice(0, 10).replaceAll("-", "");
  const randomPart = crypto
    .randomUUID()
    .replaceAll("-", "")
    .slice(0, 16)
    .toUpperCase();
  const referencePrefix =
    requestType === "service"
      ? "YRS"
      : requestType === "quotation"
        ? "YRQ"
        : "YRC";
  const reference = `${referencePrefix}-${datePart}-${randomPart}`;
  const id = crypto.randomUUID();
  const details = JSON.stringify(
    requestType === "service"
      ? { source: "website-service-request" }
      : requestType === "quotation"
        ? { source: "website-quotation-request", location, productSelection }
        : {
            source: "website-dental-chair-request",
            location,
            productSelection,
          },
  );
  const storedPhone = phone || "Not provided";
  const storedMessage =
    requestType === "service"
      ? message
      : [
          message ||
            (requestType === "dental_chair"
              ? "Dental chair request submitted without additional requirements."
              : "Quotation request submitted without additional message."),
          location ? `Location: ${location}` : "",
          productSelection
            ? `${requestType === "dental_chair" ? "Dental Chair Models" : "Products"}: ${productSelection}`
            : "",
        ]
          .filter(Boolean)
          .join("\n");

  try {
    await env.DB.prepare(
      `
      INSERT INTO requests
        (id, reference, request_type, status, customer_name, company, phone, email, service_slug, preferred_timing, message, details_json)
      VALUES (?, ?, ?, 'received', ?, ?, ?, ?, ?, ?, ?, ?)
    `,
    )
      .bind(
        id,
        reference,
        requestType,
        name,
        company || null,
        storedPhone,
        email,
        requestType === "service" ? serviceSlug : null,
        timing || null,
        storedMessage,
        details,
      )
      .run();
  } catch (error) {
    console.error(`Unable to save YR Proservice ${requestType} request`, error);
    return json(
      {
        error:
          "We could not save your request just now. Your details have not been confirmed as received. Please try again or contact YR Proservice directly.",
      },
      500,
    );
  }

  const successMessage =
    requestType === "service"
      ? "Your service request has been saved."
      : requestType === "quotation"
        ? "Your quotation request has been saved."
        : "Your dental chair request has been saved.";

  return json({ ok: true, reference, message: successMessage }, 201);
}
