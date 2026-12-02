import {
  deriveLimiterIdentifier,
  signRateLimitRequest,
} from "../../shared/request-rate-limit-protocol.js";

const BINDINGS = {
  submission: "SUBMISSION_RATE_LIMITER",
  tracking: "TRACKING_RATE_LIMITER",
};
const RATE_LIMITER_TIMEOUT_MS = 5_000;

function isValidLimiterResponse(response) {
  return response &&
    typeof response.status === "number" &&
    typeof response.text === "function";
}

export async function checkDurableObjectRateLimit({ env, request, email, endpoint }) {
  try {
    const bindingName = BINDINGS[endpoint];
    const namespace = bindingName && env[bindingName];
    const idSecret = env.RATE_LIMIT_ID_SECRET;
    const callSecret = env.RATE_LIMIT_CALL_SECRET;
    if (
      env.RATE_LIMIT_BACKEND !== "durable-object" ||
      !namespace ||
      typeof namespace.idFromName !== "function" ||
      typeof namespace.get !== "function" ||
      !idSecret ||
      !callSecret
    ) {
      throw new Error("Rate limiter is not configured.");
    }

    const emailKey = await deriveLimiterIdentifier(idSecret, endpoint, "email", email);
    const ip = request.headers.get("CF-Connecting-IP")?.trim() || "";
    const ipKey = ip
      ? await deriveLimiterIdentifier(idSecret, endpoint, "ip", ip)
      : null;
    const fields = {
      endpoint,
      emailKey,
      ipKey,
      issuedAt: Date.now(),
      requestId: crypto.randomUUID(),
    };
    const signature = await signRateLimitRequest(callSecret, fields);
    const stub = namespace.get(namespace.idFromName("yrproservice-rate-limiter"));
    const controller = new AbortController();
    let timeoutId;
    const timeout = new Promise((_, reject) => {
      timeoutId = setTimeout(() => {
        controller.abort();
        reject(new Error("Rate limiter request timed out."));
      }, RATE_LIMITER_TIMEOUT_MS);
    });
    const invocation = (async () => {
      const response = await stub.fetch(
        new Request("https://rate-limiter.internal/check", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Rate-Limit-Signature": signature,
          },
          body: JSON.stringify(fields),
          signal: controller.signal,
        }),
      );
      if (!isValidLimiterResponse(response) || response.status !== 200) {
        throw new Error("Rate limiter returned an invalid response.");
      }

      const contentType = response.headers.get("content-type") || "";
      if (!contentType.toLowerCase().includes("application/json")) {
        throw new Error("Rate limiter returned an invalid response.");
      }
      const responseBody = await response.text();
      if (responseBody.length > 1024) {
        throw new Error("Rate limiter returned an invalid response.");
      }
      const result = JSON.parse(responseBody);
      if (
        !result ||
        typeof result !== "object" ||
        Array.isArray(result) ||
        Object.keys(result).length !== 1 ||
        typeof result.allowed !== "boolean"
      ) {
        throw new Error("Rate limiter returned an invalid response.");
      }
      return result.allowed;
    })();

    try {
      return await Promise.race([invocation, timeout]);
    } finally {
      clearTimeout(timeoutId);
    }
  } catch {
    throw new Error("Durable Object rate limiter is unavailable.");
  }
}
