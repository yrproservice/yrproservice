import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { onRequest as submitRequest } from "../functions/api/requests.js";
import { onRequest as trackRequest } from "../functions/api/track.js";
import { checkDurableObjectRateLimit } from "../functions/_utils/request-rate-limit.js";
import {
  deriveLimiterIdentifier,
  signRateLimitRequest,
} from "../shared/request-rate-limit-protocol.js";
import {
  SubmissionRateLimiter,
  TrackingRateLimiter,
} from "../rate-limit-service/src/index.js";

const ID_SECRET = "test-rate-limit-identifier-key-000000000000";
const CALL_SECRET = "test-rate-limit-call-auth-key-0000000000000";
const EMAIL_KEY = "1".repeat(64);
const IP_KEY = "2".repeat(64);

function makeStorage({ failTransaction = false, failAlarm = false } = {}) {
  const db = new DatabaseSync(":memory:");
  let alarm = null;
  const sql = {
    exec(query, ...values) {
      const statement = db.prepare(query);
      if (/^\s*(SELECT|PRAGMA)\b/i.test(query)) {
        return { toArray: () => statement.all(...values) };
      }
      statement.run(...values);
      return { toArray: () => [] };
    },
  };
  return {
    sql,
    close: () => db.close(),
    async getAlarm() {
      if (failAlarm) throw new Error("storage alarm failure");
      return alarm;
    },
    async setAlarm(value) {
      if (failAlarm) throw new Error("storage alarm failure");
      alarm = value;
    },
    transactionSync(callback) {
      if (failTransaction) throw new Error("storage transaction failure");
      db.exec("BEGIN IMMEDIATE");
      try {
        const result = callback();
        db.exec("COMMIT");
        return result;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

function makeLimiter(ClassType, options = {}) {
  const storage = makeStorage(options);
  return {
    storage,
    limiter: new ClassType({ storage }, { RATE_LIMIT_CALL_SECRET: CALL_SECRET }),
  };
}

function makeFields(endpoint, overrides = {}) {
  return {
    endpoint,
    emailKey: EMAIL_KEY,
    ipKey: IP_KEY,
    issuedAt: Date.now(),
    requestId: crypto.randomUUID(),
    ...overrides,
  };
}

async function signedRequest(fields, secret = CALL_SECRET, signatureOverride) {
  const signature = signatureOverride === undefined
    ? await signRateLimitRequest(secret, fields)
    : signatureOverride;
  return new Request("https://rate-limiter.internal/check", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Rate-Limit-Signature": signature,
    },
    body: JSON.stringify(fields),
  });
}

async function check(limiter, endpoint, overrides = {}) {
  const fields = makeFields(endpoint, overrides);
  const response = await limiter.fetch(await signedRequest(fields));
  return { fields, response, body: await response.json() };
}

function makeDb({ requestRow = null, failQuery = false } = {}) {
  const statements = [];
  return {
    statements,
    prepare(sql) {
      return {
        bind(...values) {
          return {
            async run() {
              statements.push({ sql, values });
              return { meta: { changes: 1 } };
            },
            async first() {
              statements.push({ sql, values });
              if (failQuery) throw new Error("D1 query failure");
              if (sql.includes("SELECT reference, request_type, status, created_at")) {
                return requestRow;
              }
              return null;
            },
          };
        },
      };
    },
  };
}

function makeNamespace({ response, reject } = {}) {
  const calls = [];
  return {
    calls,
    idFromName(name) {
      calls.push({ objectName: name });
      return { name };
    },
    get(id) {
      return {
        async fetch(request) {
          const body = await request.clone().json();
          calls.push({
            body,
            signature: request.headers.get("X-Rate-Limit-Signature"),
            objectName: id.name,
          });
          if (reject) throw new Error("binding unavailable");
          return response || Response.json({ allowed: true });
        },
      };
    },
  };
}

function makeProductionEnv(DB, options = {}) {
  return {
    DB,
    RATE_LIMIT_BACKEND: "durable-object",
    RATE_LIMIT_ID_SECRET: ID_SECRET,
    RATE_LIMIT_CALL_SECRET: CALL_SECRET,
    SUBMISSION_RATE_LIMITER: options.submission || makeNamespace(),
    TRACKING_RATE_LIMITER: options.tracking || makeNamespace(),
  };
}

function validSubmission() {
  return new Request("https://yrproservice.test/api/requests", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "CF-Connecting-IP": "203.0.113.10",
    },
    body: JSON.stringify({
      requestType: "service",
      name: "Clinic",
      phone: "0123456789",
      email: "Clinic@example.com",
      service: "dental-chair-installation",
      message: "Please contact us.",
    }),
  });
}

function validTracking() {
  return new Request("https://yrproservice.test/api/track", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "CF-Connecting-IP": "203.0.113.10",
      "Origin": "https://yrproservice.test",
    },
    body: JSON.stringify({
      reference: "YRS-20261116-ABC123",
      email: "Clinic@example.com",
    }),
  });
}

test("HMAC identifiers normalize email and separate endpoint and dimension keys", async () => {
  const normalized = await deriveLimiterIdentifier(
    ID_SECRET,
    "submission",
    "email",
    "  Clinic@Example.com ",
  );
  assert.equal(
    normalized,
    await deriveLimiterIdentifier(ID_SECRET, "submission", "email", "clinic@example.com"),
  );
  assert.notEqual(
    normalized,
    await deriveLimiterIdentifier(ID_SECRET, "tracking", "email", "clinic@example.com"),
  );
  assert.notEqual(
    normalized,
    await deriveLimiterIdentifier(ID_SECRET, "submission", "ip", "clinic@example.com"),
  );
});

test("submission and tracking enforce exact email and IP quota boundaries", async (t) => {
  await t.test("submission email limit is 5 per hour", async () => {
    const { limiter, storage } = makeLimiter(SubmissionRateLimiter);
    try {
      for (let index = 0; index < 5; index += 1) {
        assert.equal((await check(limiter, "submission", {
          ipKey: index.toString(16).padStart(64, "0"),
        })).body.allowed, true);
      }
      assert.equal((await check(limiter, "submission", {
        ipKey: "a".repeat(64),
      })).body.allowed, false);
    } finally {
      storage.close();
    }
  });

  await t.test("submission IP limit is 20 per hour", async () => {
    const { limiter, storage } = makeLimiter(SubmissionRateLimiter);
    try {
      for (let index = 0; index < 20; index += 1) {
        assert.equal((await check(limiter, "submission", {
          emailKey: index.toString(16).padStart(64, "0"),
        })).body.allowed, true);
      }
      assert.equal((await check(limiter, "submission", {
        emailKey: "a".repeat(64),
      })).body.allowed, false);
    } finally {
      storage.close();
    }
  });

  await t.test("tracking email limit is 10 per 15 minutes", async () => {
    const { limiter, storage } = makeLimiter(TrackingRateLimiter);
    try {
      for (let index = 0; index < 10; index += 1) {
        assert.equal((await check(limiter, "tracking", {
          ipKey: index.toString(16).padStart(64, "0"),
        })).body.allowed, true);
      }
      assert.equal((await check(limiter, "tracking", {
        ipKey: "a".repeat(64),
      })).body.allowed, false);
    } finally {
      storage.close();
    }
  });

  await t.test("tracking IP limit is 30 per 15 minutes", async () => {
    const { limiter, storage } = makeLimiter(TrackingRateLimiter);
    try {
      for (let index = 0; index < 30; index += 1) {
        assert.equal((await check(limiter, "tracking", {
          emailKey: index.toString(16).padStart(64, "0"),
        })).body.allowed, true);
      }
      assert.equal((await check(limiter, "tracking", {
        emailKey: "a".repeat(64),
      })).body.allowed, false);
    } finally {
      storage.close();
    }
  });
});

test("concurrent requests cannot exceed either endpoint quota", async (t) => {
  await t.test("submission email and IP counters serialize concurrently", async () => {
    const byEmail = makeLimiter(SubmissionRateLimiter);
    const byIp = makeLimiter(SubmissionRateLimiter);
    try {
      const emailResults = await Promise.all(Array.from({ length: 40 }, (_, index) =>
        check(byEmail.limiter, "submission", {
          ipKey: index.toString(16).padStart(64, "0"),
        })));
      const ipResults = await Promise.all(Array.from({ length: 40 }, (_, index) =>
        check(byIp.limiter, "submission", {
          emailKey: index.toString(16).padStart(64, "0"),
        })));
      assert.equal(emailResults.filter((result) => result.body.allowed).length, 5);
      assert.equal(ipResults.filter((result) => result.body.allowed).length, 20);
    } finally {
      byEmail.storage.close();
      byIp.storage.close();
    }
  });

  await t.test("tracking email and IP counters serialize concurrently", async () => {
    const byEmail = makeLimiter(TrackingRateLimiter);
    const byIp = makeLimiter(TrackingRateLimiter);
    try {
      const emailResults = await Promise.all(Array.from({ length: 40 }, (_, index) =>
        check(byEmail.limiter, "tracking", {
          ipKey: index.toString(16).padStart(64, "0"),
        })));
      const ipResults = await Promise.all(Array.from({ length: 40 }, (_, index) =>
        check(byIp.limiter, "tracking", {
          emailKey: index.toString(16).padStart(64, "0"),
        })));
      assert.equal(emailResults.filter((result) => result.body.allowed).length, 10);
      assert.equal(ipResults.filter((result) => result.body.allowed).length, 30);
    } finally {
      byEmail.storage.close();
      byIp.storage.close();
    }
  });
});

test("a rejected request consumes neither the email nor the IP quota", async (t) => {
  await t.test("an IP rejection does not consume email quota", async () => {
    const { limiter, storage } = makeLimiter(SubmissionRateLimiter);
    try {
      for (let index = 0; index < 20; index += 1) {
        assert.equal((await check(limiter, "submission", {
          emailKey: index.toString(16).padStart(64, "0"),
        })).body.allowed, true);
      }
      assert.equal((await check(limiter, "submission", {
        emailKey: "f".repeat(64),
      })).body.allowed, false);
      assert.equal((await check(limiter, "submission", {
        emailKey: "f".repeat(64),
        ipKey: "e".repeat(64),
      })).body.allowed, true);
    } finally {
      storage.close();
    }
  });

  await t.test("an email rejection does not consume IP quota", async () => {
    const { limiter, storage } = makeLimiter(SubmissionRateLimiter);
    try {
      for (let index = 0; index < 5; index += 1) {
        assert.equal((await check(limiter, "submission", {
          ipKey: index.toString(16).padStart(64, "0"),
        })).body.allowed, true);
      }
      assert.equal((await check(limiter, "submission", {
        ipKey: "f".repeat(64),
      })).body.allowed, false);
      assert.equal((await check(limiter, "submission", {
        emailKey: "e".repeat(64),
        ipKey: "f".repeat(64),
      })).body.allowed, true);
    } finally {
      storage.close();
    }
  });
});

test("sliding windows expire at the exact one-hour and 15-minute boundaries", async (t) => {
  const originalNow = Date.now;
  let now = 1_800_000_000_000;
  Date.now = () => now;
  try {
    await t.test("submission expires at one hour", async () => {
      const { limiter, storage } = makeLimiter(SubmissionRateLimiter);
      try {
        for (let index = 0; index < 5; index += 1) {
          assert.equal((await check(limiter, "submission", {
            ipKey: index.toString(16).padStart(64, "0"),
          })).body.allowed, true);
        }
        now += 3599 * 1000;
        assert.equal((await check(limiter, "submission", {
          ipKey: "a".repeat(64),
        })).body.allowed, false);
        now += 1000;
        assert.equal((await check(limiter, "submission", {
          ipKey: "b".repeat(64),
        })).body.allowed, true);
      } finally {
        storage.close();
      }
    });

    await t.test("tracking expires at 15 minutes", async () => {
      const { limiter, storage } = makeLimiter(TrackingRateLimiter);
      try {
        for (let index = 0; index < 10; index += 1) {
          assert.equal((await check(limiter, "tracking", {
            ipKey: index.toString(16).padStart(64, "0"),
          })).body.allowed, true);
        }
        now += 899 * 1000;
        assert.equal((await check(limiter, "tracking", {
          ipKey: "a".repeat(64),
        })).body.allowed, false);
        now += 1000;
        assert.equal((await check(limiter, "tracking", {
          ipKey: "b".repeat(64),
        })).body.allowed, true);
      } finally {
        storage.close();
      }
    });
  } finally {
    Date.now = originalNow;
  }
});

test("missing IP still enforces the email quota without creating IP events", async () => {
  const { limiter, storage } = makeLimiter(SubmissionRateLimiter);
  try {
    for (let index = 0; index < 5; index += 1) {
      assert.equal((await check(limiter, "submission", { ipKey: null })).body.allowed, true);
    }
    assert.equal((await check(limiter, "submission", { ipKey: null })).body.allowed, false);
    const rows = storage.sql.exec(
      "SELECT COUNT(*) AS count FROM rate_limit_events WHERE dimension = 'ip'",
    ).toArray();
    assert.equal(Number(rows[0].count), 0);
  } finally {
    storage.close();
  }
});

test("submission and tracking use separate Durable Object counters", async () => {
  const submission = makeLimiter(SubmissionRateLimiter);
  const tracking = makeLimiter(TrackingRateLimiter);
  try {
    for (let index = 0; index < 5; index += 1) {
      assert.equal((await check(submission.limiter, "submission")).body.allowed, true);
    }
    assert.equal((await check(submission.limiter, "submission")).body.allowed, false);
    assert.equal((await check(tracking.limiter, "tracking")).body.allowed, true);
  } finally {
    submission.storage.close();
    tracking.storage.close();
  }
});

test("authentication rejects invalid signatures and stale new requests", async () => {
  const { limiter, storage } = makeLimiter(SubmissionRateLimiter);
  try {
    const invalidFields = makeFields("submission");
    const invalid = await limiter.fetch(await signedRequest(
      invalidFields,
      CALL_SECRET,
      "0".repeat(64),
    ));
    assert.equal(invalid.status, 401);

    const staleFields = makeFields("submission", {
      issuedAt: Date.now() - 10 * 60 * 1000,
    });
    const stale = await limiter.fetch(await signedRequest(staleFields));
    assert.equal(stale.status, 401);
    assert.equal(Number(storage.sql.exec(
      "SELECT COUNT(*) AS count FROM rate_limit_events",
    ).toArray()[0].count), 0);
  } finally {
    storage.close();
  }
});

test("authenticated replays are rejected without incrementing counters", async () => {
  const { limiter, storage } = makeLimiter(SubmissionRateLimiter);
  try {
    const fields = makeFields("submission");
    const request = await signedRequest(fields);
    const first = await limiter.fetch(request.clone());
    const retry = await limiter.fetch(request.clone());
    assert.deepEqual(await first.json(), { allowed: true });
    assert.equal(retry.status, 409);
    assert.equal(Number(storage.sql.exec(
      "SELECT COUNT(*) AS count FROM rate_limit_events",
    ).toArray()[0].count), 2);

    const changedFields = { ...fields, emailKey: "a".repeat(64) };
    const changed = await limiter.fetch(await signedRequest(changedFields));
    assert.equal(changed.status, 409);
    assert.equal(Number(storage.sql.exec(
      "SELECT COUNT(*) AS count FROM rate_limit_events",
    ).toArray()[0].count), 2);
  } finally {
    storage.close();
  }
});

test("24-hour cleanup removes expired events and replay receipts", async () => {
  const originalNow = Date.now;
  let now = 1_800_000_000_000;
  Date.now = () => now;
  const { limiter, storage } = makeLimiter(SubmissionRateLimiter);
  try {
    const first = await check(limiter, "submission");
    assert.equal(first.body.allowed, true);
    now += 24 * 60 * 60 * 1000 + 1000;
    await limiter.alarm();
    assert.equal(Number(storage.sql.exec(
      "SELECT COUNT(*) AS count FROM rate_limit_events",
    ).toArray()[0].count), 0);
    assert.equal(Number(storage.sql.exec(
      "SELECT COUNT(*) AS count FROM rate_limit_receipts",
    ).toArray()[0].count), 0);
  } finally {
    storage.close();
    Date.now = originalNow;
  }
});

test("missing secrets and Durable Object storage failures fail closed", async (t) => {
  await t.test("storage transaction failures return an internal service error", async () => {
    const { limiter, storage } = makeLimiter(SubmissionRateLimiter, { failTransaction: true });
    try {
      const result = await check(limiter, "submission");
      assert.equal(result.response.status, 503);
    } finally {
      storage.close();
    }
  });

  await t.test("alarm storage failures return an internal service error", async () => {
    const { limiter, storage } = makeLimiter(SubmissionRateLimiter, { failAlarm: true });
    try {
      const result = await check(limiter, "submission");
      assert.equal(result.response.status, 503);
    } finally {
      storage.close();
    }
  });

  await t.test("missing call secret returns an internal service error", async () => {
    const storage = makeStorage();
    const limiter = new SubmissionRateLimiter({ storage }, {});
    try {
      const result = await check(limiter, "submission");
      assert.equal(result.response.status, 503);
    } finally {
      storage.close();
    }
  });
});

test("Production handlers fail closed before request insertion or tracking lookup", async (t) => {
  await t.test("successful Production calls use the Durable Object, not migration 0008 tables", async () => {
    const submissionDB = makeDb();
    const submissionLimiter = makeNamespace();
    const submissionResponse = await submitRequest({
      request: validSubmission(),
      env: makeProductionEnv(submissionDB, { submission: submissionLimiter }),
    });
    assert.equal(submissionResponse.status, 201);
    assert.equal(submissionLimiter.calls.some((call) => call.body), true);
    assert.equal(
      submissionDB.statements.some(({ sql }) =>
        /request_submission_attempts|request_tracking_attempts/.test(sql)),
      false,
    );

    const trackingDB = makeDb();
    const trackingLimiter = makeNamespace();
    const trackingResponse = await trackRequest({
      request: validTracking(),
      env: makeProductionEnv(trackingDB, { tracking: trackingLimiter }),
    });
    assert.equal(trackingResponse.status, 404);
    assert.equal(trackingLimiter.calls.some((call) => call.body), true);
    assert.equal(
      trackingDB.statements.some(({ sql }) =>
        /request_submission_attempts|request_tracking_attempts/.test(sql)),
      false,
    );
  });

  await t.test("a failed submission limiter prevents request insertion", async () => {
    const DB = makeDb();
    const unavailable = makeNamespace({
      response: Response.json({ error: "unavailable" }, { status: 503 }),
    });
    const response = await submitRequest({
      request: validSubmission(),
      env: makeProductionEnv(DB, { submission: unavailable }),
    });
    assert.equal(response.status, 503);
    assert.equal(DB.statements.some(({ sql }) => sql.includes("INSERT INTO requests")), false);
  });

  await t.test("a rejected submission limiter prevents request insertion", async () => {
    const DB = makeDb();
    const denied = makeNamespace({ response: Response.json({ allowed: false }) });
    const response = await submitRequest({
      request: validSubmission(),
      env: makeProductionEnv(DB, { submission: denied }),
    });
    assert.equal(response.status, 429);
    assert.equal(DB.statements.some(({ sql }) => sql.includes("INSERT INTO requests")), false);
  });

  await t.test("a failed tracking limiter prevents request lookup", async () => {
    const DB = makeDb();
    const unavailable = makeNamespace({
      response: Response.json({ error: "unavailable" }, { status: 503 }),
    });
    const response = await trackRequest({
      request: validTracking(),
      env: makeProductionEnv(DB, { tracking: unavailable }),
    });
    assert.equal(response.status, 503);
    assert.equal(DB.statements.some(({ sql }) => sql.includes("SELECT reference, request_type")), false);
  });

  await t.test("a rejected tracking limiter prevents request lookup", async () => {
    const DB = makeDb();
    const denied = makeNamespace({ response: Response.json({ allowed: false }) });
    const response = await trackRequest({
      request: validTracking(),
      env: makeProductionEnv(DB, { tracking: denied }),
    });
    assert.equal(response.status, 429);
    assert.equal(DB.statements.some(({ sql }) => sql.includes("SELECT reference, request_type")), false);
  });

  await t.test("a malformed limiter response fails closed", async () => {
    const DB = makeDb();
    const malformed = makeNamespace({ response: Response.json({ allowed: "yes" }) });
    const response = await submitRequest({
      request: validSubmission(),
      env: makeProductionEnv(DB, { submission: malformed }),
    });
    assert.equal(response.status, 503);
    assert.equal(DB.statements.some(({ sql }) => sql.includes("INSERT INTO requests")), false);
  });

  await t.test("a timed-out limiter call aborts and prevents request insertion", async () => {
    const DB = makeDb();
    let aborted = false;
    const timeoutBinding = {
      idFromName: () => ({}),
      get: () => ({
        fetch(request) {
          return new Promise((resolve, reject) => {
            request.signal.addEventListener("abort", () => {
              aborted = true;
              reject(new Error("simulated limiter timeout"));
            }, { once: true });
          });
        },
      }),
    };
    const response = await submitRequest({
      request: validSubmission(),
      env: makeProductionEnv(DB, { submission: timeoutBinding }),
    });
    assert.equal(response.status, 503);
    assert.equal(aborted, true);
    assert.equal(DB.statements.some(({ sql }) => sql.includes("INSERT INTO requests")), false);
  });

  await t.test("an authentication rejection fails closed", async () => {
    const DB = makeDb();
    const rejected = makeNamespace({
      response: Response.json({ error: "unauthorized" }, { status: 401 }),
    });
    const response = await submitRequest({
      request: validSubmission(),
      env: makeProductionEnv(DB, { submission: rejected }),
    });
    assert.equal(response.status, 503);
    assert.equal(DB.statements.some(({ sql }) => sql.includes("INSERT INTO requests")), false);
  });

  await t.test("an unavailable binding or secret does not fall back to D1", async () => {
    const DB = makeDb();
    const env = makeProductionEnv(DB);
    delete env.SUBMISSION_RATE_LIMITER;
    const response = await submitRequest({ request: validSubmission(), env });
    assert.equal(response.status, 503);
    assert.equal(DB.statements.some(({ sql }) => sql.includes("request_submission_attempts")), false);

    const noSecret = makeProductionEnv(DB);
    delete noSecret.RATE_LIMIT_ID_SECRET;
    const secretResponse = await trackRequest({ request: validTracking(), env: noSecret });
    assert.equal(secretResponse.status, 503);
    assert.equal(DB.statements.some(({ sql }) => sql.includes("request_tracking_attempts")), false);
    assert.equal(DB.statements.some(({ sql }) => sql.includes("SELECT reference, request_type")), false);
  });

  await t.test("service invocation failures do not fall back to D1", async () => {
    const DB = makeDb();
    const unavailable = makeNamespace({ reject: true });
    const response = await trackRequest({
      request: validTracking(),
      env: makeProductionEnv(DB, { tracking: unavailable }),
    });
    assert.equal(response.status, 503);
    assert.equal(DB.statements.some(({ sql }) => sql.includes("request_tracking_attempts")), false);
    assert.equal(DB.statements.some(({ sql }) => sql.includes("SELECT reference, request_type")), false);
  });
});

test("Pages sends only HMAC identifiers to the direct Durable Object binding", async () => {
  const namespace = makeNamespace();
  const env = makeProductionEnv(makeDb(), { submission: namespace });
  await checkDurableObjectRateLimit({
    env,
    request: validSubmission(),
    email: "clinic@example.com",
    endpoint: "submission",
  });
  const call = namespace.calls.find((entry) => entry.body);
  assert.equal(call.objectName, "yrproservice-rate-limiter");
  assert.equal(JSON.stringify(call.body).includes("clinic@example.com"), false);
  assert.equal(JSON.stringify(call.body).includes("203.0.113.10"), false);
  assert.match(call.body.emailKey, /^[0-9a-f]{64}$/);
  assert.match(call.body.ipKey, /^[0-9a-f]{64}$/);
});

test("Pages omits the IP identifier when CF-Connecting-IP is missing", async () => {
  const namespace = makeNamespace();
  await checkDurableObjectRateLimit({
    env: makeProductionEnv(makeDb(), { submission: namespace }),
    request: new Request("https://yrproservice.test/api/requests", { method: "POST" }),
    email: "clinic@example.com",
    endpoint: "submission",
  });
  const call = namespace.calls.find((entry) => entry.body);
  assert.equal(call.body.ipKey, null);
});
