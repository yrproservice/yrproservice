import {
  fingerprintRateLimitRequest,
  verifyRateLimitRequest,
} from "../../shared/request-rate-limit-protocol.js";

const DAY_SECONDS = 24 * 60 * 60;
const CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
const MAX_CLOCK_SKEW_MS = 2 * 60 * 1000;
const HASH_PATTERN = /^[0-9a-f]{64}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const POLICIES = {
  submission: {
    emailLimit: 5,
    ipLimit: 20,
    windowSeconds: 60 * 60,
  },
  tracking: {
    emailLimit: 10,
    ipLimit: 30,
    windowSeconds: 15 * 60,
  },
};

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function validFields(fields, endpoint) {
  return fields &&
    typeof fields === "object" &&
    !Array.isArray(fields) &&
    fields.endpoint === endpoint &&
    HASH_PATTERN.test(fields.emailKey) &&
    (fields.ipKey === null || HASH_PATTERN.test(fields.ipKey)) &&
    Number.isSafeInteger(fields.issuedAt) &&
    UUID_PATTERN.test(fields.requestId);
}

class RateLimiterBase {
  constructor(ctx, env, endpoint) {
    this.ctx = ctx;
    this.env = env;
    this.endpoint = endpoint;
    this.policy = POLICIES[endpoint];
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS rate_limit_events (
        request_id TEXT NOT NULL,
        dimension TEXT NOT NULL,
        subject_hash TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (request_id, dimension)
      )
    `);
    this.ctx.storage.sql.exec(`
      CREATE INDEX IF NOT EXISTS idx_rate_limit_events_subject_time
      ON rate_limit_events(subject_hash, created_at)
    `);
    this.ctx.storage.sql.exec(`
      CREATE INDEX IF NOT EXISTS idx_rate_limit_events_created
      ON rate_limit_events(created_at)
    `);
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS rate_limit_receipts (
        request_id TEXT PRIMARY KEY,
        fingerprint TEXT NOT NULL,
        allowed INTEGER NOT NULL CHECK (allowed IN (0, 1)),
        created_at INTEGER NOT NULL
      )
    `);
    this.ctx.storage.sql.exec(`
      CREATE INDEX IF NOT EXISTS idx_rate_limit_receipts_created
      ON rate_limit_receipts(created_at)
    `);
  }

  async fetch(request) {
    if (request.method !== "POST" || new URL(request.url).pathname !== "/check") {
      return jsonResponse({ error: "Not found." }, 404);
    }

    let fields;
    try {
      const body = await request.text();
      if (body.length > 2048) return jsonResponse({ error: "Invalid request." }, 400);
      fields = JSON.parse(body);
    } catch {
      return jsonResponse({ error: "Invalid request." }, 400);
    }
    if (!validFields(fields, this.endpoint)) {
      return jsonResponse({ error: "Invalid request." }, 400);
    }

    let authenticated;
    let fingerprint;
    try {
      authenticated = await verifyRateLimitRequest(
        this.env.RATE_LIMIT_CALL_SECRET,
        fields,
        request.headers.get("X-Rate-Limit-Signature"),
      );
      fingerprint = await fingerprintRateLimitRequest(fields);
    } catch {
      return jsonResponse({ error: "Rate limiter unavailable." }, 503);
    }
    if (!authenticated) return jsonResponse({ error: "Unauthorized." }, 401);

    try {
      const alarm = await this.ctx.storage.getAlarm();
      if (alarm === null) {
        await this.ctx.storage.setAlarm(Date.now() + CLEANUP_INTERVAL_MS);
      }

      const nowMilliseconds = Date.now();
      const now = Math.floor(nowMilliseconds / 1000);
      const result = this.ctx.storage.transactionSync(() =>
        this.applyLimit(fields, fingerprint, nowMilliseconds, now),
      );
      if (result.kind === "unauthorized") {
        return jsonResponse({ error: "Unauthorized." }, 401);
      }
      if (result.kind === "replay" || result.kind === "conflict") {
        return jsonResponse({ error: "Request replay rejected." }, 409);
      }
      return jsonResponse({ allowed: result.allowed });
    } catch {
      console.error("Durable Object rate limiter storage operation failed.");
      return jsonResponse({ error: "Rate limiter unavailable." }, 503);
    }
  }

  applyLimit(fields, fingerprint, nowMilliseconds, now) {
    const sql = this.ctx.storage.sql;
    const retentionCutoff = now - DAY_SECONDS;
    sql.exec("DELETE FROM rate_limit_events WHERE created_at < ?", retentionCutoff);
    sql.exec("DELETE FROM rate_limit_receipts WHERE created_at < ?", retentionCutoff);

    const prior = sql.exec(
      "SELECT fingerprint, allowed FROM rate_limit_receipts WHERE request_id = ?",
      fields.requestId,
    ).toArray()[0];
    if (prior) {
      return {
        kind: prior.fingerprint === fingerprint ? "replay" : "conflict",
      };
    }

    if (Math.abs(nowMilliseconds - fields.issuedAt) > MAX_CLOCK_SKEW_MS) {
      return { kind: "unauthorized" };
    }

    const windowStart = now - this.policy.windowSeconds;
    const emailCount = Number(sql.exec(
      `SELECT COUNT(*) AS count FROM rate_limit_events
       WHERE subject_hash = ? AND created_at > ?`,
      fields.emailKey,
      windowStart,
    ).toArray()[0].count);
    const ipCount = fields.ipKey
      ? Number(sql.exec(
          `SELECT COUNT(*) AS count FROM rate_limit_events
           WHERE subject_hash = ? AND created_at > ?`,
          fields.ipKey,
          windowStart,
        ).toArray()[0].count)
      : 0;
    const allowed = emailCount < this.policy.emailLimit &&
      (!fields.ipKey || ipCount < this.policy.ipLimit);

    if (allowed) {
      sql.exec(
        `INSERT INTO rate_limit_events (request_id, dimension, subject_hash, created_at)
         VALUES (?, 'email', ?, ?)`,
        fields.requestId,
        fields.emailKey,
        now,
      );
      if (fields.ipKey) {
        sql.exec(
          `INSERT INTO rate_limit_events (request_id, dimension, subject_hash, created_at)
           VALUES (?, 'ip', ?, ?)`,
          fields.requestId,
          fields.ipKey,
          now,
        );
      }
    }

    sql.exec(
      `INSERT INTO rate_limit_receipts (request_id, fingerprint, allowed, created_at)
       VALUES (?, ?, ?, ?)`,
      fields.requestId,
      fingerprint,
      allowed ? 1 : 0,
      now,
    );
    return { kind: "decision", allowed };
  }

  async alarm() {
    const now = Math.floor(Date.now() / 1000);
    this.ctx.storage.transactionSync(() => {
      const cutoff = now - DAY_SECONDS;
      this.ctx.storage.sql.exec(
        "DELETE FROM rate_limit_events WHERE created_at < ?",
        cutoff,
      );
      this.ctx.storage.sql.exec(
        "DELETE FROM rate_limit_receipts WHERE created_at < ?",
        cutoff,
      );
    });
    await this.ctx.storage.setAlarm(Date.now() + CLEANUP_INTERVAL_MS);
  }
}

export class SubmissionRateLimiter extends RateLimiterBase {
  constructor(ctx, env) {
    super(ctx, env, "submission");
  }
}

export class TrackingRateLimiter extends RateLimiterBase {
  constructor(ctx, env) {
    super(ctx, env, "tracking");
  }
}

export default {
  async fetch() {
    return new Response("Not found.", { status: 404 });
  },
};
