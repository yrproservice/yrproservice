import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { onRequestPatch as updateRequest } from "../functions/api/admin/requests.js";
import { onRequestGet as getAdminSession, onRequestPost as startAdminSession, onRequestPatch as heartbeatAdminSession, onRequestDelete as logoutAdminSession } from "../functions/api/admin/session.js";
import { onRequestPost as publishCms } from "../functions/api/cms/admin/publish.js";
import { onRequestPost as saveCmsPage } from "../functions/api/cms/admin/pages.js";
import { servicesCmsTemplate } from "../src/data/servicesCmsTemplate.js";
import { onRequestPatch as updateCmsMedia, onRequestDelete as archiveCmsMedia } from "../functions/api/cms/admin/media.js";
import { onRequestGet as previewCmsPage } from "../functions/api/cms/admin/preview.js";
import { onRequestGet as getPublicCmsPages } from "../functions/api/cms/public/pages.js";
import { onRequestPost as saveCmsSetting } from "../functions/api/cms/admin/settings.js";
import { onRequest as getPublicCmsProducts } from "../functions/api/cms/public/products.js";

const cryptoApi = globalThis.crypto || webcrypto;
const originalFetch = globalThis.fetch;
const signingKey = await cryptoApi.subtle.generateKey(
  {
    name: "RSASSA-PKCS1-v1_5",
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
    hash: "SHA-256",
  },
  true,
  ["sign", "verify"],
);
const publicJwk = await cryptoApi.subtle.exportKey("jwk", signingKey.publicKey);
publicJwk.kid = "test-access-key";

function encodeSegment(value) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

async function createAccessToken() {
  const header = encodeSegment({ alg: "RS256", kid: publicJwk.kid });
  const claims = encodeSegment({
    iss: "https://team.example.test",
    aud: ["admin-api-audience"],
    exp: Math.floor(Date.now() / 1000) + 300,
    email: "yr.proservice@gmail.com",
  });
  const content = `${header}.${claims}`;
  const signature = await cryptoApi.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    signingKey.privateKey,
    new TextEncoder().encode(content),
  );
  return `${content}.${Buffer.from(signature).toString("base64url")}`;
}

const accessToken = await createAccessToken();

globalThis.fetch = async (input, init) => {
  if (String(input) === "https://team.example.test/cdn-cgi/access/certs") {
    return new Response(JSON.stringify({ keys: [publicJwk] }), {
      headers: { "Content-Type": "application/json" },
    });
  }
  return originalFetch(input, init);
};

test.after(() => {
  globalThis.fetch = originalFetch;
});

function adminContext(path, body, env) {
  return {
    request: new Request(`https://yrproservice.test${path}`, {
      method: path.includes("/api/admin/requests") ? "PATCH" : "POST",
      headers: {
        "Cf-Access-Jwt-Assertion": accessToken,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    }),
    env,
  };
}

const adminConfig = {
  ACCESS_TEAM_DOMAIN: "team.example.test",
  ACCESS_AUD: "admin-api-audience",
  ADMIN_EMAILS: "yr.proservice@gmail.com",
};

// SQLite-backed D1 adapter for transaction-integrity tests. Unlike the unit
// mocks, it executes real SQLite statements and rolls back the entire batch.
function makeSQLiteD1() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync(new URL("../migrations/0002_create_cms.sql", import.meta.url), "utf8"));
  sqlite.exec(readFileSync(new URL("../migrations/0003_page_metadata_versions.sql", import.meta.url), "utf8"));
  return {
    sqlite,
    beforeBatch: null,
    prepare(sql) {
      return {
        sql,
        values: [],
        bind(...values) { this.values = values; return this; },
        async first() { return sqlite.prepare(sql).get(...this.values) ?? null; },
        async all() { return { results: sqlite.prepare(sql).all(...this.values) }; },
        async run() {
          const result = sqlite.prepare(sql).run(...this.values);
          return { meta: { changes: Number(result.changes) } };
        },
      };
    },
    async batch(statements) {
      if (this.beforeBatch) {
        const hook = this.beforeBatch;
        this.beforeBatch = null;
        hook(sqlite);
      }
      sqlite.exec("BEGIN");
      try {
        const results = statements.map((statement) => {
          const result = sqlite.prepare(statement.sql).run(...statement.values);
          return { meta: { changes: Number(result.changes) } };
        });
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
    close() { sqlite.close(); },
  };
}

function seedPublishSQLite(db) {
  db.sqlite.prepare(
    "INSERT INTO cms_pages (id, page_key, title, route, published_version_id) VALUES (?, ?, ?, ?, ?)"
  ).run("page-id", "home", "Home", "/", "previous-version");
  const insertVersion = db.sqlite.prepare(
    "INSERT INTO cms_page_versions (id, page_id, version_number, state, title, route, content_json, created_at) VALUES (?, 'page-id', ?, ?, 'Home', '/', ?, ?)"
  );
  insertVersion.run("previous-version", 1, "published", JSON.stringify({ sections: [] }), "2026-11-19T00:00:00.000Z");
  insertVersion.run("draft-version", 2, "draft", JSON.stringify({ sections: [] }), "2026-11-20T00:00:00.000Z");
}

function seedPageSaveSQLite(db) {
  db.sqlite.prepare(
    "INSERT INTO cms_pages (id, page_key, title, route) VALUES (?, ?, ?, ?)"
  ).run("page-save-id", "cms-test-page", "Original title", "/cms-test-page");
  db.sqlite.prepare(
    "INSERT INTO cms_page_versions (id, page_id, version_number, state, title, route, content_json, created_at) VALUES (?, ?, 1, 'draft', ?, ?, ?, ?)"
  ).run(
    "page-save-draft", "page-save-id", "Original title", "/cms-test-page",
    JSON.stringify({ sections: [] }), "2026-11-20T07:00:00.000Z"
  );
}

function seedMediaSQLite(db, { deletedAt = null } = {}) {
  db.sqlite.prepare(`
    INSERT INTO cms_media (
      id, storage_provider, object_key, public_url, original_file_name,
      mime_type, byte_size, alt_text, deleted_at
    ) VALUES (?, 'static', ?, ?, ?, 'image/png', 24, ?, ?)
  `).run(
    "media-test-id", "static/test-image.png", "https://media.example.test/static/test-image.png",
    "original.png", "Original alt text", deletedAt
  );
}

function mediaContext(method, path, body, db) {
  return {
    request: new Request(`https://yrproservice.test${path}`, {
      method,
      headers: {
        "Cf-Access-Jwt-Assertion": accessToken,
        "Content-Type": "application/json",
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    env: { ...adminConfig, DB: db },
  };
}

function pageSaveContext(db) {
  return adminContext(
    "/api/cms/admin/pages",
    {
      pageKey: "cms-test-page",
      title: "Updated title",
      route: "/cms-test-page",
      content: { sections: [] },
      expectedDraftId: "page-save-draft",
      expectedDraftCreatedAt: "2026-11-20T07:00:00.000Z",
    },
    { ...adminConfig, DB: db },
  );
}

test("CMS page save reports a concurrent draft change as 409 after the D1 batch rolls back", async () => {
  const db = makeSQLiteD1();
  try {
    seedPageSaveSQLite(db);
    db.beforeBatch = (sqlite) => {
      sqlite.prepare("UPDATE cms_page_versions SET created_at = ? WHERE id = ?")
        .run("2026-11-21T07:00:00.000Z", "page-save-draft");
    };
    const response = await saveCmsPage(pageSaveContext(db));
    const result = await response.json();

    assert.equal(response.status, 409);
    assert.match(result.error, /changed in another session/i);
    const draft = db.sqlite.prepare(
      "SELECT title, content_json, created_at FROM cms_page_versions WHERE id = ?"
    ).get("page-save-draft");
    const page = db.sqlite.prepare("SELECT title FROM cms_pages WHERE id = ?").get("page-save-id");
    assert.equal(draft.title, "Original title");
    assert.equal(draft.content_json, JSON.stringify({ sections: [] }));
    assert.equal(draft.created_at, "2026-11-21T07:00:00.000Z");
    assert.equal(page.title, "Original title");
    assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS total FROM cms_audit_log").get().total, 0);
  } finally {
    db.close();
  }
});

test("CMS page save returns 500 and rolls back all writes when the audit insert fails", async () => {
  const db = makeSQLiteD1();
  try {
    seedPageSaveSQLite(db);
    db.beforeBatch = (sqlite) => {
      sqlite.exec(`
        CREATE TRIGGER fail_page_save_audit
        BEFORE INSERT ON cms_audit_log
        WHEN NEW.action = 'update_draft'
        BEGIN
          SELECT RAISE(ABORT, 'simulated audit storage failure');
        END;
      `);
    };
    const response = await saveCmsPage(pageSaveContext(db));
    const result = await response.json();

    assert.equal(response.status, 500);
    assert.match(result.error, /Unable to save page draft/i);
    const draft = db.sqlite.prepare(
      "SELECT title, content_json, created_at FROM cms_page_versions WHERE id = ?"
    ).get("page-save-draft");
    const page = db.sqlite.prepare("SELECT title FROM cms_pages WHERE id = ?").get("page-save-id");
    assert.equal(draft.title, "Original title");
    assert.equal(draft.content_json, JSON.stringify({ sections: [] }));
    assert.equal(draft.created_at, "2026-11-20T07:00:00.000Z");
    assert.equal(page.title, "Original title");
    assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS total FROM cms_audit_log").get().total, 0);
  } finally {
    db.close();
  }
});


function makeRequestDb({ exists = true } = {}) {
  const calls = [];
  let currentStatus = "received";
  const db = {
    calls,
    prepare(sql) {
      const statement = {
        sql,
        values: [],
        bind(...values) {
          this.values = values;
          return this;
        },
        async run() {
          calls.push(this);
          if (sql.startsWith("UPDATE requests SET status")) {
            currentStatus = this.values[0];
          }
          return { meta: { changes: 1 } };
        },
        async first() {
          calls.push(this);
          if (sql.includes("SELECT id, reference, status FROM requests")) {
            return exists ? { id: "request-id", reference: this.values[0], status: currentStatus } : null;
          }
          if (sql.includes("SELECT reference, request_type, status, created_at")) {
            return {
              reference: this.values[0],
              request_type: "service",
              status: currentStatus,
              created_at: "2026-11-16T02:00:00.000Z",
            };
          }
          return null;
        },
      };
      return statement;
    },
    async batch(statements) {
      calls.push(...statements);
      if (statements[0]?.sql.startsWith("UPDATE requests SET status")) {
        currentStatus = statements[0].values[0];
      }
      return statements.map(() => ({ meta: { changes: 1 } }));
    },
  };
  return db;
}

function makeCmsDb({
  entityType,
  publishedVersionId = "previous-version",
  targetState = "draft",
  entityExists = true,
  targetExists = true,
} = {}) {
  const entityKey = entityType === "page"
    ? "home"
    : entityType === "product"
      ? "chair-model"
      : "site.navigation";
  const entityId = entityType === "setting" ? entityKey : `${entityType}-id`;
  const entityTable = entityType === "page"
    ? "cms_pages"
    : entityType === "product"
      ? "cms_products"
      : "cms_site_settings";
  const versionTable = entityType === "page"
    ? "cms_page_versions"
    : entityType === "product"
      ? "cms_product_versions"
      : "cms_site_setting_versions";
  const entityKeyColumn = entityType === "page"
    ? "page_key"
    : entityType === "product"
      ? "product_slug"
      : "setting_key";
  const foreignKey = entityType === "page"
    ? "page_id"
    : entityType === "product"
      ? "product_id"
      : "setting_key";
  const calls = [];
  const batches = [];

  return {
    calls,
    batches,
    prepare(sql) {
      const statement = {
        sql,
        values: [],
        bind(...values) {
          this.values = values;
          return this;
        },
        async run() {
          calls.push(this);
          return { meta: { changes: 1 } };
        },
        async first() {
          calls.push(this);
          const normalizedSql = sql.replace(/\s+/g, " ");
          if (normalizedSql.includes(`FROM ${entityTable} WHERE ${entityKeyColumn} = ?`)) {
            if (!entityExists) return null;
            return { id: entityId, published_version_id: publishedVersionId };
          }
          if (normalizedSql.includes(`FROM ${versionTable} WHERE id = ? AND ${foreignKey} = ?`)) {
            if (!targetExists) return null;
            const draftContent = entityType === "page"
              ? { value_json: JSON.stringify({ sections: [] }), title: "Home", route: "/" }
              : entityType === "product"
                ? { value_json: JSON.stringify({ slug: "chair-model", name: "Chair model", purchaseType: "cart" }) }
                : { value_json: JSON.stringify({ items: [{ label: "Products", url: "/products" }] }) };
            return { id: this.values[0], version_number: 4, state: targetState, created_at: "2026-11-20T00:00:00.000Z", ...draftContent };
          }
          return null;
        },
      };
      return statement;
    },
    async batch(statements) {
      batches.push(statements);
      return statements.map(() => ({ meta: { changes: 1 } }));
    },
  };
}

test("Admin status update saves the allowed status and returns the updated request", async () => {
  const db = makeRequestDb();
  const response = await updateRequest(adminContext(
    "/api/admin/requests",
    { reference: "yrs-20261116-abc123", status: "in_review" },
    { ...adminConfig, DB: db },
  ));
  const result = await response.json();

  assert.equal(response.status, 200);
  assert.deepEqual(result, {
    ok: true,
    request: {
      reference: "YRS-20261116-ABC123",
      request_type: "service",
      status: "in_review",
      created_at: "2026-11-16T02:00:00.000Z",
    },
    historyRecorded: true,
  });
  assert.ok(db.calls.some((call) =>
    call.sql.startsWith("UPDATE requests SET status") &&
    call.values[0] === "in_review" &&
    call.values[1] === "YRS-20261116-ABC123",
  ));
});

test("Admin status update rejects invalid statuses and unknown references", async () => {
  const invalidStatusDb = makeRequestDb();
  const invalidStatus = await updateRequest(adminContext(
    "/api/admin/requests",
    { reference: "YRS-20261116-ABC123", status: "pending" },
    { ...adminConfig, DB: invalidStatusDb },
  ));
  assert.equal(invalidStatus.status, 400);
  assert.equal(invalidStatusDb.calls.some((call) =>
    call.sql.startsWith("UPDATE requests SET status"),
  ), false);

  const missingRequest = await updateRequest(adminContext(
    "/api/admin/requests",
    { reference: "YRS-20261116-ABC123", status: "completed" },
    { ...adminConfig, DB: makeRequestDb({ exists: false }) },
  ));
  assert.equal(missingRequest.status, 404);
});

test("multiple authorised devices can use Admin APIs concurrently without a session lock", async () => {
  const db = makeRequestDb();
  const firstDevice = adminContext("/api/admin/requests", { reference: "YRS-20261116-ABC123", status: "in_review" }, { ...adminConfig, DB: db });
  const secondDevice = adminContext("/api/admin/requests", { reference: "YRS-20261116-ABC123", status: "completed" }, { ...adminConfig, DB: db });
  const responses = await Promise.all([updateRequest(firstDevice), updateRequest(secondDevice)]);
  assert.deepEqual(responses.map((response) => response.status), [200, 200]);
  assert.equal(db.calls.some((call) => call.sql.includes("admin_session_lock")), false);
});

test("Admin entry, refresh, heartbeat and workspace exit require only the authorised Access identity", async () => {
  const context = (path, method = "GET") => ({
    request: new Request("https://yrproservice.test" + path, { method, headers: { "Cf-Access-Jwt-Assertion": accessToken } }),
    env: adminConfig,
  });
  const accessReturn = await getAdminSession(context("/api/admin/session?access_return=1"));
  assert.equal(accessReturn.status, 303);
  assert.equal(accessReturn.headers.get("Location"), "/admin?entry=1");
  const refreshed = await getAdminSession(context("/api/admin/session"));
  assert.deepEqual(await refreshed.json(), { ok: true, authorized: true });
  const started = await startAdminSession(context("/api/admin/session", "POST"));
  assert.deepEqual(await started.json(), { ok: true, authorized: true });
  const heartbeat = await heartbeatAdminSession(context("/api/admin/session", "PATCH"));
  assert.deepEqual(await heartbeat.json(), { ok: true, authorized: true });
  const exited = await logoutAdminSession(context("/api/admin/session", "DELETE"));
  assert.deepEqual(await exited.json(), { ok: true, workspaceClosed: true, accessSessionActive: true });
  assert.equal(exited.headers.get("Set-Cookie"), null);
  const unauthorized = await startAdminSession({
    request: new Request("https://yrproservice.test/api/admin/session", { method: "POST" }),
    env: adminConfig,
  });
  assert.equal(unauthorized.status, 401);
});

for (const entityType of ["page", "product", "setting"]) {
  test(`CMS publishing updates the ${entityType} pointer and records the audit event`, async () => {
    const db = makeCmsDb({ entityType });
    const response = await publishCms(adminContext(
      "/api/cms/admin/publish",
      { entityType, entityKey: entityType === "page" ? "home" : entityType === "product" ? "chair-model" : "site.navigation", versionId: "draft-version", expectedDraftCreatedAt: "2026-11-20T00:00:00.000Z" },
      { ...adminConfig, DB: db },
    ));
    const result = await response.json();
    const batch = db.batches[0];

    assert.equal(response.status, 200);
    assert.equal(result.ok, true);
    assert.equal(result.entityType, entityType);
    assert.equal(result.version, 4);
    assert.ok(result.publishedAt);
    assert.equal(db.batches.length, 1);
    assert.equal(batch.length, 4);
    assert.ok(batch[0].sql.includes("SET state = 'published'"));
    assert.equal(batch[0].values[1], "draft-version");
    assert.ok(batch[1].sql.includes("SET state = 'archived'"));
    assert.deepEqual(batch[1].values, ["previous-version", "draft-version"]);
    if (entityType === "page") {
      assert.ok(batch[2].sql.includes("SET title = ?, route = ?, published_version_id = ?"));
      assert.equal(batch[2].values[2], "draft-version");
    } else {
      assert.ok(batch[2].sql.includes("SET published_version_id = ?"));
      assert.equal(batch[2].values[0], "draft-version");
    }
    assert.ok(batch[3].sql.includes("INSERT INTO cms_audit_log"));
    assert.match(batch[2].sql, /state = 'archived'/);
    assert.match(batch[3].sql, /CASE WHEN changes\(\) = 1 THEN 'publish' END/);
    assert.equal(batch[3].values[2], entityType);
    assert.deepEqual(JSON.parse(batch[3].values[4]), { version: 4 });
  });
}

test("CMS publish returns 409 when another publisher wins the compare-and-swap", async () => {
  const db = makeSQLiteD1();
  try {
    seedPublishSQLite(db);
    db.sqlite.prepare(
      "INSERT INTO cms_page_versions (id, page_id, version_number, state, title, route, content_json, created_at) VALUES ('winner-version', 'page-id', 3, 'archived', 'Home', '/', ?, '2026-11-21T00:00:00.000Z')"
    ).run(JSON.stringify({ sections: [] }));
    db.beforeBatch = (sqlite) => {
      sqlite.prepare("UPDATE cms_page_versions SET state='archived' WHERE id='draft-version'").run();
      sqlite.prepare("UPDATE cms_page_versions SET state='archived' WHERE id='previous-version'").run();
      sqlite.prepare("UPDATE cms_page_versions SET state='published' WHERE id='winner-version'").run();
      sqlite.prepare("UPDATE cms_pages SET published_version_id='winner-version' WHERE id='page-id'").run();
    };

    const response = await publishCms(adminContext(
      "/api/cms/admin/publish",
      { entityType: "page", entityKey: "home", versionId: "draft-version", expectedDraftCreatedAt: "2026-11-20T00:00:00.000Z" },
      { ...adminConfig, DB: db },
    ));
    const result = await response.json();

    assert.equal(response.status, 409);
    assert.match(result.error, /changed while publishing/i);
    assert.equal(db.sqlite.prepare("SELECT published_version_id FROM cms_pages WHERE id='page-id'").get().published_version_id, "winner-version");
    assert.equal(db.sqlite.prepare("SELECT state FROM cms_page_versions WHERE id='draft-version'").get().state, "archived");
    assert.equal(db.sqlite.prepare("SELECT state FROM cms_page_versions WHERE id='previous-version'").get().state, "archived");
    assert.equal(db.sqlite.prepare("SELECT state FROM cms_page_versions WHERE id='winner-version'").get().state, "published");
    assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS count FROM cms_audit_log").get().count, 0);
  } finally {
    db.close();
  }
});

test("CMS publish rolls back every earlier write when the audit insert fails", async () => {
  const db = makeSQLiteD1();
  try {
    seedPublishSQLite(db);
    db.sqlite.exec("CREATE TRIGGER reject_publish_audit BEFORE INSERT ON cms_audit_log WHEN NEW.action = 'publish' BEGIN SELECT RAISE(ABORT, 'simulated audit storage failure'); END;");

    const response = await publishCms(adminContext(
      "/api/cms/admin/publish",
      { entityType: "page", entityKey: "home", versionId: "draft-version", expectedDraftCreatedAt: "2026-11-20T00:00:00.000Z" },
      { ...adminConfig, DB: db },
    ));
    const result = await response.json();

    assert.equal(response.status, 500);
    assert.match(result.error, /unable to publish/i);
    assert.equal(db.sqlite.prepare("SELECT published_version_id FROM cms_pages WHERE id='page-id'").get().published_version_id, "previous-version");
    assert.equal(db.sqlite.prepare("SELECT state FROM cms_page_versions WHERE id='draft-version'").get().state, "draft");
    assert.equal(db.sqlite.prepare("SELECT state FROM cms_page_versions WHERE id='previous-version'").get().state, "published");
    assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS count FROM cms_audit_log").get().count, 0);
  } finally {
    db.close();
  }
});

test("CMS publishing rejects archived revisions and revisions belonging to another item", async () => {
  const archivedDb = makeCmsDb({ entityType: "page", targetState: "archived" });
  const archived = await publishCms(adminContext(
    "/api/cms/admin/publish",
    { entityType: "page", entityKey: "home", versionId: "old-version" },
    { ...adminConfig, DB: archivedDb },
  ));
  assert.equal(archived.status, 409);
  assert.equal(archivedDb.batches.length, 0);

  const foreignRevisionDb = makeCmsDb({ entityType: "page", targetExists: false });
  const foreignRevision = await publishCms(adminContext(
    "/api/cms/admin/publish",
    { entityType: "page", entityKey: "home", versionId: "foreign-version" },
    { ...adminConfig, DB: foreignRevisionDb },
  ));
  assert.equal(foreignRevision.status, 404);
  assert.equal(foreignRevisionDb.batches.length, 0);
});

test("CMS publishing does not duplicate work for the already-published revision", async () => {
  const db = makeCmsDb({
    entityType: "product",
    publishedVersionId: "current-version",
    targetState: "published",
  });
  const response = await publishCms(adminContext(
    "/api/cms/admin/publish",
    { entityType: "product", entityKey: "chair-model", versionId: "current-version" },
    { ...adminConfig, DB: db },
  ));
  const result = await response.json();

  assert.equal(response.status, 200);
  assert.deepEqual(result, {
    ok: true,
    alreadyPublished: true,
    version: 4,
  });
  assert.equal(db.batches.length, 0);
});


function makePagePreviewDb({ draft = true, published = true } = {}) {
  const calls = [];
  return {
    calls,
    prepare(sql) {
      const statement = {
        sql,
        values: [],
        bind(...values) { this.values = values; return this; },
        async first() {
          calls.push(this);
          if (!sql.includes("FROM cms_pages p")) return null;
          return {
            page_key: "home",
            title: "Home",
            route: "/",
            draft_id: draft ? "draft-id" : null,
            draft_version: draft ? 7 : null,
            draft_content: draft ? JSON.stringify({ sections: [{ id: "draft" }] }) : null,
            published_version: published ? 5 : null,
            published_content: published ? JSON.stringify({ sections: [{ id: "published" }] }) : null,
          };
        },
      };
      return statement;
    },
  };
}

function adminGetContext(path, env) {
  return {
    request: new Request("https://yrproservice.test" + path, {
      method: "GET",
      headers: { "Cf-Access-Jwt-Assertion": accessToken },
    }),
    env: { ...adminConfig, DB: env },
  };
}

test("CMS page preview selects the latest saved draft ahead of the published revision", async () => {
  const db = makePagePreviewDb({ draft: true, published: true });
  const response = await previewCmsPage(adminGetContext("/api/cms/admin/preview?key=home", db));
  const result = await response.json();

  assert.equal(response.status, 200);
  assert.equal(result.page.isDraft, true);
  assert.equal(result.page.draftVersion, 7);
  assert.equal(result.page.publishedVersion, 5);
  assert.deepEqual(result.page.content, { sections: [{ id: "draft" }] });
  assert.match(db.calls[0].sql, /pv\.state = 'published'/);
});

test("CMS page preview falls back to the published revision when no draft exists", async () => {
  const db = makePagePreviewDb({ draft: false, published: true });
  const response = await previewCmsPage(adminGetContext("/api/cms/admin/preview?key=home", db));
  const result = await response.json();

  assert.equal(response.status, 200);
  assert.equal(result.page.isDraft, false);
  assert.equal(result.page.draftVersion, null);
  assert.equal(result.page.publishedVersion, 5);
  assert.deepEqual(result.page.content, { sections: [{ id: "published" }] });
});

test("CMS page preview does not fall back to an archived or invalid published pointer", async () => {
  const db = makePagePreviewDb({ draft: false, published: false });
  const response = await previewCmsPage(adminGetContext("/api/cms/admin/preview?key=home", db));
  assert.equal(response.status, 404);
});

test("public CMS page endpoint explicitly selects published revisions only", async () => {
  let sqlSeen = "";
  const db = {
    prepare(sql) {
      sqlSeen = sql;
      return {
        bind() { return this; },
        async first() { return null; },
      };
    },
  };
  const response = await getPublicCmsPages({
    request: new Request("https://yrproservice.test/api/cms/public/pages?key=home"),
    env: { DB: db },
  });
  assert.equal(response.status, 404);
  assert.match(sqlSeen, /v\.state = 'published'/);
});

test("public CMS product endpoint explicitly selects published revisions only", async () => {
  let sqlSeen = "";
  const db = {
    prepare(sql) {
      sqlSeen = sql;
      return {
        bind() { return this; },
        async first() { return null; },
      };
    },
  };
  const response = await getPublicCmsProducts({
    request: new Request("https://yrproservice.test/api/cms/public/products?slug=chair-model"),
    env: { DB: db },
  });
  assert.equal(response.status, 404);
  assert.match(sqlSeen, /v\.state = 'published'/);
});

test("public CMS product responses remove only Preview R2 media URLs", async () => {
  const previewUrl = "https://pub-64b2b23602564b2ca2ced6d0fa39041f.r2.dev/cms/preview.webp";
  const productionUrl = "https://pub-production-example.r2.dev/cms/product.webp";
  const externalUrl = "https://images.example.com/product.webp";
  const product = {
    slug: "chair-model",
    img: previewUrl,
    gallery: [{ url: previewUrl }, { url: productionUrl }, { url: externalUrl }],
  };
  const row = { product_json: JSON.stringify(product), version_number: 4 };
  const db = {
    prepare() {
      return {
        bind() { return this; },
        async first() { return row; },
        async all() { return { results: [{ product_slug: product.slug, product_json: row.product_json }] }; },
      };
    },
  };

  const singleResponse = await getPublicCmsProducts({
    request: new Request("https://yrproservice.test/api/cms/public/products?slug=chair-model"),
    env: { DB: db },
  });
  const single = await singleResponse.json();
  assert.equal(singleResponse.status, 200);
  assert.deepEqual(single, {
    ok: true,
    product: {
      ...product,
      img: "",
      gallery: [{ url: "" }, { url: productionUrl }, { url: externalUrl }],
    },
    version: 4,
  });
  assert.doesNotMatch(JSON.stringify(single), /pub-64b2b23602564b2ca2ced6d0fa39041f\.r2\.dev/);

  const listResponse = await getPublicCmsProducts({
    request: new Request("https://yrproservice.test/api/cms/public/products"),
    env: { DB: db },
  });
  const list = await listResponse.json();
  assert.equal(listResponse.status, 200);
  assert.deepEqual(list, {
    ok: true,
    products: [{
      ...product,
      img: "",
      gallery: [{ url: "" }, { url: productionUrl }, { url: externalUrl }],
    }],
    archivedSlugs: [],
  });
  assert.doesNotMatch(JSON.stringify(list), /pub-64b2b23602564b2ca2ced6d0fa39041f\.r2\.dev/);
});

test("public CMS page responses sanitize parsed and raw content in single and list shapes", async () => {
  const previewUrl = "https://pub-64b2b23602564b2ca2ced6d0fa39041f.r2.dev/cms/preview.webp";
  const productionUrl = "https://pub-production-example.r2.dev/cms/page.webp";
  const externalUrl = "https://images.example.com/brand.webp";
  const content = {
    sections: [{
      content: {
        imageUrl: previewUrl,
        gallery: [productionUrl, externalUrl],
      },
    }],
  };
  const row = {
    page_key: "home",
    title: "Home",
    route: "/",
    version_number: 5,
    content_json: JSON.stringify(content),
  };
  const db = {
    prepare() {
      return {
        bind() { return this; },
        async first() { return row; },
        async all() { return { results: [row] }; },
      };
    },
  };

  const singleResponse = await getPublicCmsPages({
    request: new Request("https://yrproservice.test/api/cms/public/pages?key=home"),
    env: { DB: db },
  });
  const single = await singleResponse.json();
  const sanitizedContent = {
    sections: [{
      content: {
        imageUrl: "",
        gallery: [productionUrl, externalUrl],
      },
    }],
  };
  assert.equal(singleResponse.status, 200);
  assert.deepEqual(single.page, {
    ...row,
    content_json: JSON.stringify(sanitizedContent),
    content: sanitizedContent,
  });
  assert.deepEqual(JSON.parse(single.page.content_json), single.page.content);
  assert.doesNotMatch(JSON.stringify(single), /pub-64b2b23602564b2ca2ced6d0fa39041f\.r2\.dev/);

  const listResponse = await getPublicCmsPages({
    request: new Request("https://yrproservice.test/api/cms/public/pages"),
    env: { DB: db },
  });
  const list = await listResponse.json();
  assert.equal(listResponse.status, 200);
  assert.deepEqual(list, {
    ok: true,
    pages: [{
      pageKey: "home",
      title: "Home",
      route: "/",
      version: 5,
      content: sanitizedContent,
    }],
  });
  assert.doesNotMatch(JSON.stringify(list), /pub-64b2b23602564b2ca2ced6d0fa39041f\.r2\.dev/);
});

function makeSettingsSaveDb({ existingDraft = null } = {}) {
  const calls = [];
  const batches = [];
  return {
    calls,
    batches,
    prepare(sql) {
      const statement = {
        sql,
        values: [],
        bind(...values) { this.values = values; return this; },
        async first() {
          calls.push(this);
          if (sql.includes("FROM cms_site_setting_versions WHERE setting_key=? AND state='draft'")) {
            return existingDraft;
          }
          if (sql.includes("COALESCE(MAX(version_number),0)")) return { version: 2 };
          return null;
        },
      };
      return statement;
    },
    async batch(statements) {
      batches.push(statements);
      return statements.map((statement, index) => ({
        meta: { changes: index === 1 ? 0 : 1 },
      }));
    },
  };
}

test("CMS settings save creates an audited draft when no prior draft exists", async () => {
  const db = makeSettingsSaveDb();
  const value = {
    items: [
      { label: "Products", url: "/products" },
      { label: "Services", url: "/services", type: "services" },
      { label: "Team", url: "/team" },
    ],
  };
  const response = await saveCmsSetting(adminContext(
    "/api/cms/admin/settings",
    { key: "site.navigation", value, expectedDraftId: null, expectedDraftCreatedAt: null, changeNote: "Navigation update" },
    { ...adminConfig, DB: db },
  ));
  const result = await response.json();

  assert.equal(response.status, 201);
  assert.equal(result.ok, true);
  assert.equal(result.auditRecorded, true);
  assert.equal(result.version, 3);
  assert.ok(result.draftId);
  assert.equal(db.batches.length, 1);
  assert.equal(db.batches[0].length, 5);
  assert.match(db.batches[0][1].sql, /SET state=state WHERE setting_key=\? AND state='draft'/);
  assert.match(db.batches[0][2].sql, /WHERE changes\(\) = \?/);
  assert.equal(db.batches[0][2].values.at(-1), 0);
  assert.match(db.batches[0][4].sql, /'save_draft'/);
});

test("CMS settings save rejects a newly appeared draft instead of overwriting it", async () => {
  const db = makeSettingsSaveDb({
    existingDraft: { id: "concurrent-draft", version_number: 3, created_at: "2026-11-20T07:00:00.000Z" },
  });
  const response = await saveCmsSetting(adminContext(
    "/api/cms/admin/settings",
    {
      key: "site.navigation",
      value: { items: [{ label: "Products", url: "/products" }] },
      expectedDraftId: null,
      expectedDraftCreatedAt: null,
    },
    { ...adminConfig, DB: db },
  ));
  const result = await response.json();

  assert.equal(response.status, 409);
  assert.match(result.error, /changed in another session/i);
  assert.equal(db.batches.length, 0);
});


import { onRequestPost as saveCmsProduct } from "../functions/api/cms/admin/products.js";

function makeCmsCreateDb() {
  const calls = [];
  const batches = [];
  return {
    calls,
    batches,
    prepare(sql) {
      const statement = {
        sql, values: [],
        bind(...values) { this.values = values; return this; },
        async first() { calls.push(this); return null; },
      };
      return statement;
    },
    async batch(statements) {
      batches.push(statements);
      return statements.map(() => ({ meta: { changes: 1 } }));
    },
  };
}

test("CMS page save creates a version-one draft and an audit record", async () => {
  const db = makeCmsCreateDb();
  const response = await saveCmsPage(adminContext(
    "/api/cms/admin/pages",
    {
      pageKey: "cms-test-page",
      title: "CMS Test Page",
      route: "/cms-test-page",
      content: { sections: [] },
      changeNote: "Create test page",
    },
    { ...adminConfig, DB: db },
  ));
  const result = await response.json();

  assert.equal(response.status, 201);
  assert.equal(result.ok, true);
  assert.equal(result.auditRecorded, true);
  assert.equal(result.version, 1);
  assert.equal(db.batches.length, 1);
  assert.equal(db.batches[0].length, 3);
  assert.match(db.batches[0][0].sql, /INSERT INTO cms_pages/);
  assert.match(db.batches[0][1].sql, /INSERT INTO cms_page_versions/);
  assert.match(db.batches[0][2].sql, /'create_draft', 'page'/);
});

test("CMS product save creates a version-one draft and an audit record", async () => {
  const db = makeCmsCreateDb();
  const response = await saveCmsProduct(adminContext(
    "/api/cms/admin/products",
    {
      product: {
        slug: "cms-test-product",
        name: "CMS Test Product",
        purchaseType: "cart",
        requestFlow: "cart",
      },
    },
    { ...adminConfig, DB: db },
  ));
  const result = await response.json();

  assert.equal(response.status, 201);
  assert.equal(result.ok, true);
  assert.equal(result.auditRecorded, true);
  assert.equal(result.version, 1);
  assert.equal(db.batches.length, 1);
  assert.equal(db.batches[0].length, 3);
  assert.match(db.batches[0][0].sql, /INSERT INTO cms_products/);
  assert.match(db.batches[0][1].sql, /INSERT INTO cms_product_versions/);
  assert.match(db.batches[0][2].sql, /'create_draft', 'product'/);
});


import { onRequestPost as restoreCmsRevision } from "../functions/api/cms/admin/history.js";

test("CMS product revision restore creates a new audited draft without publishing it", async () => {
  const calls = [];
  const batches = [];
  const db = {
    calls,
    batches,
    prepare(sql) {
      const statement = {
        sql, values: [],
        bind(...values) { this.values = values; return this; },
        async first() {
          calls.push(this);
          if (sql.includes("FROM cms_products WHERE product_slug = ?")) {
            return { id: "product-id" };
          }
          if (sql.includes("FROM cms_product_versions WHERE id = ? AND product_id = ?")) {
            return {
              version_number: 2,
              content: JSON.stringify({
                slug: "chair-model",
                name: "Chair model",
                purchaseType: "cart",
              }),
            };
          }
          if (sql.includes("FROM cms_product_versions WHERE product_id = ? AND state = 'draft'")) {
            return null;
          }
          if (sql.includes("COALESCE(MAX(version_number), 0)")) return { version: 4 };
          return null;
        },
      };
      return statement;
    },
    async batch(statements) {
      batches.push(statements);
      return statements.map(() => ({ meta: { changes: 1 } }));
    },
  };

  const response = await restoreCmsRevision(adminContext(
    "/api/cms/admin/history",
    {
      entityType: "product",
      entityKey: "chair-model",
      versionId: "old-product-version",
      expectedDraftId: null,
      expectedDraftCreatedAt: null,
    },
    { ...adminConfig, DB: db },
  ));
  const result = await response.json();

  assert.equal(response.status, 201);
  assert.equal(result.ok, true);
  assert.equal(result.auditRecorded, true);
  assert.equal(result.version, 5);
  assert.equal(result.restoredFrom, 2);
  assert.ok(result.draftId);
  assert.equal(batches.length, 1);
  assert.equal(batches[0].length, 3);
  assert.match(batches[0][0].sql, /UPDATE cms_product_versions SET state = state/);
  assert.match(batches[0][1].sql, /INSERT INTO cms_product_versions/);
  assert.match(batches[0][1].sql, /'draft'/);
  assert.match(batches[0][2].sql, /'restore_revision_as_draft'/);
});

function makeMediaRestoreDb({ archived = true, batchChanges = [1, 1] } = {}) {
  const calls = [];
  const batches = [];
  return {
    calls,
    batches,
    prepare(sql) {
      return {
        sql,
        values: [],
        bind(...values) { this.values = values; return this; },
        async first() {
          calls.push(this);
          if (sql.includes("FROM cms_media WHERE id=? AND deleted_at IS NOT NULL")) {
            return archived ? { id: "media-id", storage_provider: "r2", object_key: "cms/original-image.png" } : null;
          }
          return null;
        },
      };
    },
    async batch(statements) {
      batches.push(statements);
      return statements.map((statement, index) => ({
        meta: { changes: batchChanges[index] ?? 1 },
      }));
    },
  };
}

function mediaPatchContext(db, mediaBinding) {
  return {
    request: new Request("https://yrproservice.test/api/cms/admin/media?id=media-id", {
      method: "PATCH",
      headers: {
        "Cf-Access-Jwt-Assertion": accessToken,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ action: "restore" }),
    }),
    env: { ...adminConfig, DB: db, CMS_MEDIA: mediaBinding },
  };
}

test("CMS media restore requires the original R2 object before changing the archive record", async () => {
  const db = makeMediaRestoreDb();
  const response = await updateCmsMedia(mediaPatchContext(db, {
    async head(key) {
      assert.equal(key, "cms/original-image.png");
      return null;
    },
  }));
  const result = await response.json();

  assert.equal(response.status, 409);
  assert.match(result.error, /missing from Preview R2/i);
  assert.equal(db.batches.length, 0);
});

test("CMS media restore reactivates an existing R2 object and records the audit event", async () => {
  const db = makeMediaRestoreDb();
  const response = await updateCmsMedia(mediaPatchContext(db, {
    async head(key) {
      assert.equal(key, "cms/original-image.png");
      return { key, size: 1234 };
    },
  }));
  const result = await response.json();

  assert.equal(response.status, 200);
  assert.deepEqual(result, { ok: true, restored: true, auditRecorded: true });
  assert.equal(db.batches.length, 1);
  assert.equal(db.batches[0].length, 2);
  assert.match(db.batches[0][0].sql, /UPDATE cms_media SET deleted_at=NULL/);
  assert.match(db.batches[0][1].sql, /CASE WHEN changes\(\) = 1 THEN 'restore_media' END/);
});


import { onRequestPost as uploadCmsMedia } from "../functions/api/cms/admin/media.js";

function makeRevisionRestoreDb(entityType) {
  const calls = [];
  const batches = [];
  const entityId = entityType === "setting" ? "site.navigation" : entityType + "-id";
  const entityTable = entityType === "page" ? "cms_pages" : entityType === "setting" ? "cms_site_settings" : "cms_products";
  const keyColumn = entityType === "page" ? "page_key" : entityType === "setting" ? "setting_key" : "product_slug";
  const versionTable = entityType === "page" ? "cms_page_versions" : entityType === "setting" ? "cms_site_setting_versions" : "cms_product_versions";
  const foreignKey = entityType === "page" ? "page_id" : entityType === "setting" ? "setting_key" : "product_id";
  const content = entityType === "page"
    ? { sections: [] }
    : { items: [{ label: "Products", url: "/products" }] };
  return {
    calls,
    batches,
    prepare(sql) {
      return {
        sql, values: [],
        bind(...values) { this.values = values; return this; },
        async first() {
          calls.push(this);
          if (sql.includes(`FROM ${entityTable} WHERE ${keyColumn} = ?`)) return { id: entityId };
          if (sql.includes(`FROM ${versionTable} WHERE id = ? AND ${foreignKey} = ?`)) {
            return {
              version_number: 2,
              content: JSON.stringify(content),
              ...(entityType === "page" ? { title: "Home", route: "/" } : {}),
            };
          }
          if (sql.includes(`FROM ${versionTable} WHERE ${foreignKey} = ? AND state = 'draft'`)) return null;
          if (sql.includes("COALESCE(MAX(version_number), 0)")) return { version: 4 };
          return null;
        },
      };
    },
    async batch(statements) {
      batches.push(statements);
      return statements.map(() => ({ meta: { changes: 1 } }));
    },
  };
}

test("CMS page revision restore creates a new page draft and leaves the published pointer unchanged", async () => {
  const db = makeRevisionRestoreDb("page");
  const response = await restoreCmsRevision(adminContext(
    "/api/cms/admin/history",
    {
      entityType: "page",
      entityKey: "home",
      versionId: "old-page-version",
      expectedDraftId: null,
      expectedDraftCreatedAt: null,
    },
    { ...adminConfig, DB: db },
  ));
  const result = await response.json();

  assert.equal(response.status, 201);
  assert.equal(result.ok, true);
  assert.equal(result.version, 5);
  assert.equal(result.restoredFrom, 2);
  assert.equal(result.auditRecorded, true);
  assert.equal(db.batches.length, 1);
  assert.equal(db.batches[0].length, 4);
  assert.match(db.batches[0][1].sql, /INSERT INTO cms_page_versions/);
  assert.match(db.batches[0][1].sql, /'draft'/);
  assert.match(db.batches[0][2].sql, /UPDATE cms_pages SET title = \?, route = \?/);
  assert.match(db.batches[0][3].sql, /'restore_revision_as_draft'/);
});

test("CMS navigation setting revision restore creates a new draft and audit record", async () => {
  const db = makeRevisionRestoreDb("setting");
  const response = await restoreCmsRevision(adminContext(
    "/api/cms/admin/history",
    {
      entityType: "setting",
      entityKey: "site.navigation",
      versionId: "old-navigation-version",
      expectedDraftId: null,
      expectedDraftCreatedAt: null,
    },
    { ...adminConfig, DB: db },
  ));
  const result = await response.json();

  assert.equal(response.status, 201);
  assert.equal(result.ok, true);
  assert.equal(result.version, 5);
  assert.equal(result.restoredFrom, 2);
  assert.equal(result.auditRecorded, true);
  assert.equal(db.batches.length, 1);
  assert.equal(db.batches[0].length, 3);
  assert.match(db.batches[0][1].sql, /INSERT INTO cms_site_setting_versions/);
  assert.match(db.batches[0][1].sql, /'draft'/);
  assert.match(db.batches[0][2].sql, /'restore_revision_as_draft'/);
});

test("CMS media archive is blocked while a saved revision still references the image", async () => {
  const calls = [];
  const batches = [];
  const db = {
    calls,
    batches,
    prepare(sql) {
      return {
        sql, values: [],
        bind(...values) { this.values = values; return this; },
        async first() {
          calls.push(this);
          if (sql.includes("FROM cms_media WHERE id=? AND deleted_at IS NULL")) {
            return {
              id: "media-id",
              storage_provider: "r2",
              object_key: "cms/used-image.png",
              public_url: "https://media.example.r2.dev/cms/used-image.png",
            };
          }
          if (sql.includes("SELECT COUNT(*) AS total FROM cms_page_versions")) return { total: 1 };
          return { total: 0 };
        },
        async all() {
          calls.push(this);
          return { results: [] };
        },
      };
    },
    async batch(statements) {
      batches.push(statements);
      return statements.map(() => ({ meta: { changes: 1 } }));
    },
  };

  const response = await archiveCmsMedia({
    request: new Request("https://yrproservice.test/api/cms/admin/media?id=media-id", {
      method: "DELETE",
      headers: { "Cf-Access-Jwt-Assertion": accessToken },
    }),
    env: { ...adminConfig, DB: db },
  });
  const result = await response.json();

  assert.equal(response.status, 409);
  assert.match(result.error, /referenced by saved CMS content/i);
  assert.equal(result.usage.total, 1);
  assert.equal(db.batches.length, 0);
});


function makeMediaArchiveDb(referenceType = null) {
  const calls = [];
  const batches = [];
  const db = {
    calls,
    batches,
    prepare(sql) {
      return {
        sql, values: [],
        bind(...values) { this.values = values; return this; },
        async first() {
          calls.push(this);
          if (sql.includes("FROM cms_media WHERE id=? AND deleted_at IS NULL")) {
            return { id: "media-id", storage_provider: "r2", object_key: "cms/original-image.png", public_url: "https://media.example.r2.dev/cms/original-image.png" };
          }
          if (sql.includes("SELECT COUNT(*) AS total FROM cms_page_versions")) return { total: referenceType === "page" ? 1 : 0 };
          if (sql.includes("SELECT COUNT(*) AS total FROM cms_product_versions")) return { total: referenceType === "product" ? 1 : 0 };
          if (sql.includes("SELECT COUNT(*) AS total FROM cms_site_setting_versions")) return { total: referenceType === "setting" ? 1 : 0 };
          return { total: 0 };
        },
        async all() { calls.push(this); return { results: [] }; },
      };
    },
    async batch(statements) {
      batches.push(statements);
      return statements.map(() => ({ meta: { changes: 1 } }));
    },
  };
  return db;
}

test("CMS media archive succeeds, records its audit event, and retains the original R2 object", async () => {
  const db = makeMediaArchiveDb();
  let deleteCalls = 0;
  const response = await archiveCmsMedia({
    request: new Request("https://yrproservice.test/api/cms/admin/media?id=media-id", {
      method: "DELETE",
      headers: { "Cf-Access-Jwt-Assertion": accessToken },
    }),
    env: { ...adminConfig, DB: db, CMS_MEDIA: { async delete() { deleteCalls += 1; } } },
  });
  const result = await response.json();

  assert.equal(response.status, 200);
  assert.equal(result.ok, true);
  assert.equal(result.auditRecorded, true);
  assert.equal(db.batches.length, 1);
  assert.match(db.batches[0][0].sql, /UPDATE cms_media SET deleted_at=/);
  assert.match(db.batches[0][0].sql, /NOT EXISTS \(SELECT 1 FROM cms_page_versions/);
  assert.match(db.batches[0][0].sql, /NOT EXISTS \(SELECT 1 FROM cms_product_versions/);
  assert.match(db.batches[0][0].sql, /NOT EXISTS \(SELECT 1 FROM cms_site_setting_versions/);
  assert.match(db.batches[0][1].sql, /CASE WHEN changes\(\) = 1 THEN 'archive_media' END/);
  assert.equal(deleteCalls, 0);
});

for (const [referenceType, table] of [
  ["product", "cms_product_versions"],
  ["setting", "cms_site_setting_versions"],
]) {
  test(`CMS media archive is blocked while a saved ${referenceType} revision references the image`, async () => {
    const db = makeMediaArchiveDb(referenceType);
    const response = await archiveCmsMedia({
      request: new Request("https://yrproservice.test/api/cms/admin/media?id=media-id", {
        method: "DELETE",
        headers: { "Cf-Access-Jwt-Assertion": accessToken },
      }),
      env: { ...adminConfig, DB: db },
    });
    const result = await response.json();

    assert.equal(response.status, 409);
    assert.match(result.error, /referenced by saved CMS content/i);
    assert.equal(result.usage.total, 1);
    assert.equal(result.usage.counts[referenceType === "setting" ? "settings" : "products"], 1);
    assert.equal(db.batches.length, 0);
    assert.ok(db.calls.some((call) => call.sql.includes(`FROM ${table}`)));
  });
}


test("CMS media archive rejects a product reference added between the usage check and atomic archive", async () => {
  const countReads = { page: 0, product: 0, setting: 0 };
  const batches = [];
  const db = {
    batches,
    prepare(sql) {
      return {
        sql,
        bind(...values) { this.values = values; return this; },
        async first() {
          if (sql.includes("FROM cms_media WHERE id=? AND deleted_at IS NULL")) {
            return { id: "media-id", storage_provider: "r2", object_key: "cms/race-image.png", public_url: "https://media.example.r2.dev/cms/race-image.png" };
          }
          for (const [key, table] of [["page", "cms_page_versions"], ["product", "cms_product_versions"], ["setting", "cms_site_setting_versions"]]) {
            if (sql.includes(`FROM ${table}`)) {
              countReads[key] += 1;
              return { total: key === "product" && countReads[key] > 1 ? 1 : 0 };
            }
          }
          return { total: 0 };
        },
        async all() { return { results: [] }; },
      };
    },
    async batch(statements) {
      batches.push(statements);
      return statements.map(() => ({ meta: { changes: 0 } }));
    },
  };

  const response = await archiveCmsMedia({
    request: new Request("https://yrproservice.test/api/cms/admin/media?id=media-id", {
      method: "DELETE",
      headers: { "Cf-Access-Jwt-Assertion": accessToken },
    }),
    env: { ...adminConfig, DB: db },
  });
  const result = await response.json();

  assert.equal(response.status, 409);
  assert.match(result.error, /became referenced/i);
  assert.equal(result.usage.counts.products, 1);
  assert.equal(batches.length, 1);
  assert.equal(countReads.product, 2);
});


for (const [referenceType, table, countKey] of [
  ["page", "cms_page_versions", "pages"],
  ["setting", "cms_site_setting_versions", "settings"],
]) {
  test(`CMS media archive rejects a ${referenceType} reference added between the usage check and atomic archive`, async () => {
    const countReads = { page: 0, product: 0, setting: 0 };
    const batches = [];
    const db = {
      batches,
      prepare(sql) {
        return {
          sql,
          bind(...values) { this.values = values; return this; },
          async first() {
            if (sql.includes("FROM cms_media WHERE id=? AND deleted_at IS NULL")) {
              return { id: "media-id", storage_provider: "r2", object_key: "cms/race-image.png", public_url: "https://media.example.r2.dev/cms/race-image.png" };
            }
            for (const [key, versionTable] of [["page", "cms_page_versions"], ["product", "cms_product_versions"], ["setting", "cms_site_setting_versions"]]) {
              if (sql.includes(`FROM ${versionTable}`)) {
                countReads[key] += 1;
                return { total: key === referenceType && countReads[key] > 1 ? 1 : 0 };
              }
            }
            return { total: 0 };
          },
          async all() { return { results: [] }; },
        };
      },
      async batch(statements) {
        batches.push(statements);
        return statements.map(() => ({ meta: { changes: 0 } }));
      },
    };

    const response = await archiveCmsMedia({
      request: new Request("https://yrproservice.test/api/cms/admin/media?id=media-id", {
        method: "DELETE",
        headers: { "Cf-Access-Jwt-Assertion": accessToken },
      }),
      env: { ...adminConfig, DB: db },
    });
    const result = await response.json();

    assert.equal(response.status, 409);
    assert.match(result.error, /became referenced/i);
    assert.equal(result.usage.counts[countKey], 1);
    assert.equal(batches.length, 1);
    assert.equal(countReads[referenceType], 2);
  });
}


function makeExistingCmsDraftDb(type, { updateChanges = [1, 1, 1] } = {}) {
  const calls = [];
  const batches = [];
  const entityId = type === "setting" ? "site.navigation" : type + "-id";
  const draftId = type + "-draft-id";
  const draftContent = type === "page"
    ? JSON.stringify({ sections: [] })
    : type === "product"
      ? JSON.stringify({ slug: "cms-test-product", name: "CMS Test Product", purchaseType: "cart", requestFlow: "cart" })
      : undefined;
  return {
    calls,
    batches,
    prepare(sql) {
      const statement = {
        sql, values: [],
        bind(...values) { this.values = values; return this; },
        async first() {
          calls.push(this);
          if (type === "page" && sql.includes("FROM cms_pages WHERE page_key")) return { id: entityId, published_version_id: null };
          if (type === "product" && sql.includes("SELECT id FROM cms_products WHERE product_slug")) return { id: entityId };
          if (sql.includes("SELECT p.id") && sql.includes("LEFT JOIN cms_page_versions")) return null;
          if (type === "page" && sql.includes("FROM cms_page_versions WHERE page_id = ? AND state = 'draft'")) {
            return { id: draftId, version_number: 2, created_at: "2026-11-20T07:00:00.000Z", content_json: draftContent };
          }
          if (type === "product" && sql.includes("FROM cms_product_versions WHERE product_id = ? AND state = 'draft'")) {
            return { id: draftId, version_number: 2, created_at: "2026-11-20T07:00:00.000Z", product_json: draftContent };
          }
          if (type === "setting" && sql.includes("FROM cms_site_setting_versions WHERE setting_key=? AND state='draft'")) {
            return { id: draftId, version_number: 2, created_at: "2026-11-20T07:00:00.000Z" };
          }
          if (type === "setting" && sql.includes("COALESCE(MAX(version_number),0)")) return { version: 2 };
          return null;
        },
      };
      return statement;
    },
    async batch(statements) {
      batches.push(statements);
      return statements.map((_, index) => ({ meta: { changes: updateChanges[index] ?? 1 } }));
    },
  };
}

test("CMS page save updates the existing draft snapshot and records an audit event", async () => {
  const db = makeExistingCmsDraftDb("page");
  const response = await saveCmsPage(adminContext(
    "/api/cms/admin/pages",
    {
      pageKey: "cms-test-page",
      title: "Updated CMS Test Page",
      route: "/cms-test-page",
      content: { sections: [] },
      expectedDraftId: "page-draft-id",
      expectedDraftCreatedAt: "2026-11-20T07:00:00.000Z",
    },
    { ...adminConfig, DB: db },
  ));
  const result = await response.json();

  assert.equal(response.status, 200);
  assert.equal(result.ok, true);
  assert.equal(result.auditRecorded, true);
  assert.equal(result.version, 2);
  assert.equal(db.batches.length, 1);
  assert.equal(db.batches[0].length, 3);
  assert.match(db.batches[0][0].sql, /content_json = \?/);
  assert.match(db.batches[0][2].sql, /THEN 'update_draft' END, 'page'/);
});

test("CMS Services page can save its reserved /services route only for its existing page record", async () => {
  const content = JSON.parse(JSON.stringify(servicesCmsTemplate));
  const db = makeExistingCmsDraftDb("page");
  const response = await saveCmsPage(adminContext("/api/cms/admin/pages", {
    pageKey: "services", title: "Services", route: "/services", content,
    expectedDraftId: "page-draft-id", expectedDraftCreatedAt: "2026-11-20T07:00:00.000Z",
  }, { ...adminConfig, DB: db }));
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.ok, true);
  assert.equal(result.auditRecorded, true);
  assert.equal(result.version, 2);
  assert.equal(db.batches.length, 1);
});

test("CMS cannot create a new page on the reserved /services route", async () => {
  const db = makeCmsCreateDb();
  const response = await saveCmsPage(adminContext("/api/cms/admin/pages", {
    pageKey: "new-services-page", title: "New Services Page", route: "/services", content: { sections: [] },
  }, { ...adminConfig, DB: db }));
  const result = await response.json();
  assert.equal(response.status, 400);
  assert.match(result.error, /route is reserved/i);
  assert.equal(db.batches.length, 0);
});

test("CMS cannot recreate the Services page when its existing page record is missing", async () => {
  const db = makeCmsCreateDb();
  const response = await saveCmsPage(adminContext("/api/cms/admin/pages", {
    pageKey: "services", title: "Services", route: "/services",
    content: JSON.parse(JSON.stringify(servicesCmsTemplate)),
  }, { ...adminConfig, DB: db }));
  const result = await response.json();
  assert.equal(response.status, 409);
  assert.match(result.error, /existing Services page record could not be found/i);
  assert.equal(db.batches.length, 0);
});

test("CMS product save updates the existing draft snapshot and records an audit event", async () => {
  const db = makeExistingCmsDraftDb("product");
  const response = await saveCmsProduct(adminContext(
    "/api/cms/admin/products",
    {
      product: {
        slug: "cms-test-product",
        name: "Updated CMS Test Product",
        purchaseType: "cart",
        requestFlow: "cart",
      },
      expectedDraftId: "product-draft-id",
      expectedDraftCreatedAt: "2026-11-20T07:00:00.000Z",
    },
    { ...adminConfig, DB: db },
  ));
  const result = await response.json();

  assert.equal(response.status, 200);
  assert.equal(result.ok, true);
  assert.equal(result.auditRecorded, true);
  assert.equal(result.version, 2);
  assert.equal(db.batches.length, 1);
  assert.equal(db.batches[0].length, 3);
  assert.match(db.batches[0][0].sql, /UPDATE cms_product_versions SET product_json/);
  assert.match(db.batches[0][2].sql, /THEN 'update_draft' END, 'product'/);
});

test("CMS navigation setting save replaces the exact current draft with an audited version", async () => {
  const db = makeExistingCmsDraftDb("setting");
  const response = await saveCmsSetting(adminContext(
    "/api/cms/admin/settings",
    {
      key: "site.navigation",
      value: { items: [{ label: "Products", url: "/products" }, { label: "Services", url: "/services" }] },
      expectedDraftId: "setting-draft-id",
      expectedDraftCreatedAt: "2026-11-20T07:00:00.000Z",
      changeNote: "Update navigation",
    },
    { ...adminConfig, DB: db },
  ));
  const result = await response.json();

  assert.equal(response.status, 201);
  assert.equal(result.ok, true);
  assert.equal(result.auditRecorded, true);
  assert.equal(result.version, 3);
  assert.ok(result.draftId);
  assert.equal(db.batches.length, 1);
  assert.equal(db.batches[0].length, 5);
  assert.match(db.batches[0][1].sql, /SET state='archived' WHERE id=\?/);
  assert.match(db.batches[0][2].sql, /WHERE changes\(\) = \?/);
  assert.equal(db.batches[0][2].values.at(-1), 1);
  assert.match(db.batches[0][4].sql, /'save_draft'/);
});

test("CMS page save rejects a stale draft snapshot without writing metadata or audit records", async () => {
  const db = makeExistingCmsDraftDb("page", { updateChanges: [0, 0, 0] });
  const response = await saveCmsPage(adminContext(
    "/api/cms/admin/pages",
    {
      pageKey: "cms-test-page",
      title: "Stale CMS Test Page",
      route: "/cms-test-page",
      content: { sections: [] },
      expectedDraftId: "page-draft-id",
      expectedDraftCreatedAt: "2026-11-20T07:00:00.000Z",
    },
    { ...adminConfig, DB: db },
  ));
  const result = await response.json();

  assert.equal(response.status, 409);
  assert.match(result.error, /changed in another session/i);
  assert.equal(db.batches.length, 1);
  assert.match(db.batches[0][0].sql, /created_at = \? AND content_json = \?/);
});

test("CMS product save rejects a stale draft snapshot without writing metadata or audit records", async () => {
  const db = makeExistingCmsDraftDb("product", { updateChanges: [0, 0, 0] });
  const response = await saveCmsProduct(adminContext(
    "/api/cms/admin/products",
    {
      product: {
        slug: "cms-test-product",
        name: "Stale CMS Test Product",
        purchaseType: "cart",
        requestFlow: "cart",
      },
      expectedDraftId: "product-draft-id",
      expectedDraftCreatedAt: "2026-11-20T07:00:00.000Z",
    },
    { ...adminConfig, DB: db },
  ));
  const result = await response.json();

  assert.equal(response.status, 409);
  assert.match(result.error, /changed in another session/i);
  assert.equal(db.batches.length, 1);
  assert.match(db.batches[0][0].sql, /created_at = \? AND product_json = \?/);
});


function makeSettingsExistingDraftDb({ batchChanges = [1, 1, 1, 1, 1], latestVersion = 3 } = {}) {
  const batches = [];
  return {
    batches,
    prepare(sql) {
      return {
        sql, values: [],
        bind(...values) { this.values = values; return this; },
        async first() {
          if (sql.includes("FROM cms_site_setting_versions WHERE setting_key=? AND state='draft'")) {
            return { id: "current-navigation-draft", version_number: 3, created_at: "2026-11-20T07:00:00.000Z" };
          }
          if (sql.includes("COALESCE(MAX(version_number),0)")) return { version: latestVersion };
          return null;
        },
      };
    },
    async batch(statements) {
      batches.push(statements);
      return statements.map((_, index) => ({ meta: { changes: batchChanges[index] ?? 1 } }));
    },
  };
}

test("CMS settings save archives the exact expected draft before creating its replacement", async () => {
  const db = makeSettingsExistingDraftDb();
  const response = await saveCmsSetting(adminContext(
    "/api/cms/admin/settings",
    {
      key: "site.navigation",
      value: { items: [{ label: "Products", url: "/products" }, { label: "Team", url: "/team" }] },
      expectedDraftId: "current-navigation-draft",
      expectedDraftCreatedAt: "2026-11-20T07:00:00.000Z",
      changeNote: "Replace navigation draft",
    },
    { ...adminConfig, DB: db },
  ));
  const result = await response.json();

  assert.equal(response.status, 201);
  assert.equal(result.ok, true);
  assert.equal(result.auditRecorded, true);
  assert.equal(result.version, 4);
  assert.ok(result.draftId);
  assert.equal(db.batches.length, 1);
  assert.equal(db.batches[0].length, 5);
  assert.match(db.batches[0][1].sql, /SET state='archived' WHERE id=\? AND setting_key=\? AND state='draft'/);
  assert.equal(db.batches[0][1].values[0], "current-navigation-draft");
  assert.match(db.batches[0][2].sql, /WHERE changes\(\) = \?/);
  assert.equal(db.batches[0][2].values.at(-1), 1);
  assert.match(db.batches[0][4].sql, /'save_draft'/);
});

test("CMS settings save rejects a draft changed after the editor snapshot was loaded", async () => {
  const db = makeSettingsExistingDraftDb({ batchChanges: [1, 0, 0, 0, 0] });
  const response = await saveCmsSetting(adminContext(
    "/api/cms/admin/settings",
    {
      key: "site.navigation",
      value: { items: [{ label: "Services", url: "/services" }] },
      expectedDraftId: "current-navigation-draft",
      expectedDraftCreatedAt: "2026-11-20T07:00:00.000Z",
    },
    { ...adminConfig, DB: db },
  ));
  const result = await response.json();

  assert.equal(response.status, 409);
  assert.match(result.error, /changed in another session/i);
  assert.equal(db.batches.length, 1);
  assert.match(db.batches[0][1].sql, /WHERE id=\? AND setting_key=\? AND state='draft'/);
  assert.match(db.batches[0][2].sql, /WHERE changes\(\) = \?/);
  assert.equal(db.batches[0][2].values.at(-1), 1);
});



test("CMS media restore reports a concurrent restore as 409 after audit guard rollback", async () => {
  const db = makeSQLiteD1();
  try {
    seedMediaSQLite(db, { deletedAt: "2026-11-20T07:00:00.000Z" });
    db.beforeBatch = (sqlite) => {
      sqlite.prepare("UPDATE cms_media SET deleted_at = NULL WHERE id = ?").run("media-test-id");
    };
    const response = await updateCmsMedia(mediaContext(
      "PATCH", "/api/cms/admin/media?id=media-test-id", { action: "restore" }, db
    ));
    const result = await response.json();
    assert.equal(response.status, 409);
    assert.match(result.error, /changed in another session/i);
    assert.equal(db.sqlite.prepare("SELECT deleted_at FROM cms_media WHERE id = ?").get("media-test-id").deleted_at, null);
    assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS total FROM cms_audit_log").get().total, 0);
  } finally { db.close(); }
});

test("CMS media metadata reports a concurrent edit as 409 and preserves the competing value", async () => {
  const db = makeSQLiteD1();
  try {
    seedMediaSQLite(db);
    db.beforeBatch = (sqlite) => {
      sqlite.prepare("UPDATE cms_media SET alt_text = ? WHERE id = ?")
        .run("Changed in another session", "media-test-id");
    };
    const response = await updateCmsMedia(mediaContext(
      "PATCH", "/api/cms/admin/media?id=media-test-id", { altText: "My new alt text" }, db
    ));
    const result = await response.json();
    assert.equal(response.status, 409);
    assert.match(result.error, /changed in another session/i);
    assert.equal(db.sqlite.prepare("SELECT alt_text FROM cms_media WHERE id = ?").get("media-test-id").alt_text, "Changed in another session");
    assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS total FROM cms_audit_log").get().total, 0);
  } finally { db.close(); }
});

test("CMS media archive reports a newly referenced image as 409 and keeps the active media row", async () => {
  const db = makeSQLiteD1();
  try {
    seedMediaSQLite(db);
    db.beforeBatch = (sqlite) => {
      sqlite.prepare("INSERT INTO cms_pages (id, page_key, title, route) VALUES (?, ?, ?, ?)")
        .run("media-page-id", "media-page", "Media page", "/media-page");
      sqlite.prepare("INSERT INTO cms_page_versions (id, page_id, version_number, state, content_json) VALUES (?, ?, 1, 'published', ?)")
        .run("media-page-version", "media-page-id", JSON.stringify({ sections: [], image: "https://media.example.test/static/test-image.png" }));
    };
    const response = await archiveCmsMedia(mediaContext(
      "DELETE", "/api/cms/admin/media?id=media-test-id", undefined, db
    ));
    const result = await response.json();
    assert.equal(response.status, 409);
    assert.match(result.error, /became referenced/i);
    assert.equal(result.usage.total, 1);
    assert.equal(db.sqlite.prepare("SELECT deleted_at FROM cms_media WHERE id = ?").get("media-test-id").deleted_at, null);
    assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS total FROM cms_audit_log").get().total, 0);
  } finally { db.close(); }
});

test("CMS media metadata rolls back its update when audit storage fails", async () => {
  const db = makeSQLiteD1();
  try {
    seedMediaSQLite(db);
    db.beforeBatch = (sqlite) => sqlite.exec(`
      CREATE TRIGGER fail_media_metadata_audit
      BEFORE INSERT ON cms_audit_log
      WHEN NEW.action = 'update_media_metadata'
      BEGIN
        SELECT RAISE(ABORT, 'simulated audit storage failure');
      END;
    `);
    const response = await updateCmsMedia(mediaContext(
      "PATCH", "/api/cms/admin/media?id=media-test-id", { altText: "Updated alt text" }, db
    ));
    assert.equal(response.status, 500);
    assert.equal(db.sqlite.prepare("SELECT alt_text FROM cms_media WHERE id = ?").get("media-test-id").alt_text, "Original alt text");
    assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS total FROM cms_audit_log").get().total, 0);
  } finally { db.close(); }
});

test("CMS media upload preserves its R2 object when the D1 batch outcome is ambiguous", async () => {
  const bytes = new Uint8Array(24);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
  bytes.set([0, 0, 0, 13, 73, 72, 68, 82], 8);
  bytes.set([0, 0, 0, 1, 0, 0, 0, 1], 16);
  const form = new FormData();
  form.set("file", new Blob([bytes], { type: "image/png" }), "test-image.png");
  form.set("altText", "Test image");
  let putCalls = 0;
  let deleteCalls = 0;
  let submittedStatements = [];
  const db = {
    prepare(sql) {
      return { sql, bind(...values) { this.values = values; return this; } };
    },
    async batch(statements) {
      submittedStatements = statements;
      throw new Error("Simulated transport interruption after D1 batch submission");
    },
  };
  const response = await uploadCmsMedia({
    request: new Request("https://yrproservice.test/api/cms/admin/media", {
      method: "POST",
      headers: { "Cf-Access-Jwt-Assertion": accessToken },
      body: form,
    }),
    env: {
      ...adminConfig,
      DB: db,
      CMS_MEDIA_PUBLIC_BASE: "https://media.example.r2.dev",
      CMS_MEDIA: {
        async put() { putCalls += 1; },
        async delete() { deleteCalls += 1; },
      },
    },
  });
  const result = await response.json();

  assert.equal(response.status, 500);
  assert.equal(result.outcome, "ambiguous");
  assert.match(result.error, /retained to avoid breaking/i);
  assert.ok(result.mediaId);
  assert.equal(putCalls, 1);
  assert.equal(deleteCalls, 0);
  assert.match(submittedStatements[1].sql, /CASE WHEN changes\(\) = 1 THEN 'upload_media' END/);
});

for (const scenario of [
  {
    name: "rejects SVG uploads before writing to R2",
    bytes: new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
    type: "image/svg+xml",
    expectedStatus: 415,
  },
  {
    name: "rejects a declared MIME type that does not match the image bytes",
    bytes: (() => {
      const bytes = new Uint8Array(24);
      bytes.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
      bytes.set([0, 0, 0, 13, 73, 72, 68, 82], 8);
      bytes.set([0, 0, 0, 1, 0, 0, 0, 1], 16);
      return bytes;
    })(),
    type: "image/jpeg",
    expectedStatus: 415,
  },
  {
    name: "rejects empty image uploads before writing to R2",
    bytes: new Uint8Array(),
    type: "image/png",
    expectedStatus: 400,
  },
]) {
  test(`CMS media upload ${scenario.name}`, async () => {
    const form = new FormData();
    form.set("file", new Blob([scenario.bytes], { type: scenario.type }), "invalid-image");
    let putCalls = 0;
    const db = {
      prepare(sql) { return { sql, bind() { return this; } }; },
      async batch() { throw new Error("D1 must not be reached for invalid uploads"); },
    };
    const response = await uploadCmsMedia({
      request: new Request("https://yrproservice.test/api/cms/admin/media", {
        method: "POST",
        headers: { "Cf-Access-Jwt-Assertion": accessToken },
        body: form,
      }),
      env: {
        ...adminConfig,
        DB: db,
        CMS_MEDIA_PUBLIC_BASE: "https://media.example.r2.dev",
        CMS_MEDIA: { async put() { putCalls += 1; } },
      },
    });
    assert.equal(response.status, scenario.expectedStatus);
    assert.equal(putCalls, 0);
  });
}


function seedSettingsSQLite(db) {
  db.sqlite.prepare(
    "INSERT INTO cms_site_settings (setting_key, updated_at) VALUES (?, ?)"
  ).run("site.navigation", "2026-11-20T07:00:00.000Z");
  db.sqlite.prepare(
    "INSERT INTO cms_site_setting_versions (id, setting_key, version_number, state, value_json, created_at) VALUES (?, ?, 1, 'draft', ?, ?)"
  ).run(
    "settings-draft", "site.navigation",
    JSON.stringify({ items: [{ label: "Products", url: "/products" }] }),
    "2026-11-20T07:00:00.000Z"
  );
}

function settingsSaveSQLiteContext(db) {
  return adminContext(
    "/api/cms/admin/settings",
    {
      key: "site.navigation",
      value: { items: [{ label: "Services", url: "/services" }] },
      expectedDraftId: "settings-draft",
      expectedDraftCreatedAt: "2026-11-20T07:00:00.000Z",
    },
    { ...adminConfig, DB: db },
  );
}

test("CMS settings save detects a concurrent timestamp change using real SQLite and preserves the competing draft", async () => {
  const db = makeSQLiteD1();
  try {
    seedSettingsSQLite(db);
    db.beforeBatch = (sqlite) => {
      sqlite.prepare("UPDATE cms_site_setting_versions SET created_at = ? WHERE id = ?")
        .run("2026-11-21T07:00:00.000Z", "settings-draft");
    };

    const response = await saveCmsSetting(settingsSaveSQLiteContext(db));
    const result = await response.json();

    assert.equal(response.status, 409);
    assert.match(result.error, /changed in another session/i);
    const versions = db.sqlite.prepare(
      "SELECT id, state, created_at FROM cms_site_setting_versions WHERE setting_key = ? ORDER BY version_number"
    ).all("site.navigation").map((row) => ({ ...row }));
    assert.deepEqual(versions, [{
      id: "settings-draft",
      state: "draft",
      created_at: "2026-11-21T07:00:00.000Z",
    }]);
    assert.equal(
      db.sqlite.prepare("SELECT updated_at FROM cms_site_settings WHERE setting_key = ?")
        .get("site.navigation").updated_at,
      "2026-11-20T07:00:00.000Z",
    );
    assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS total FROM cms_audit_log").get().total, 0);
  } finally {
    db.close();
  }
});

test("CMS settings save rolls back draft replacement and metadata when the audit insert fails in real SQLite", async () => {
  const db = makeSQLiteD1();
  try {
    seedSettingsSQLite(db);
    db.beforeBatch = (sqlite) => {
      sqlite.exec(`
        CREATE TRIGGER fail_settings_save_audit
        BEFORE INSERT ON cms_audit_log
        WHEN NEW.action = 'save_draft'
        BEGIN
          SELECT RAISE(ABORT, 'simulated settings audit storage failure');
        END;
      `);
    };

    const response = await saveCmsSetting(settingsSaveSQLiteContext(db));
    const result = await response.json();

    assert.equal(response.status, 500);
    assert.match(result.error, /Unable to save settings draft/i);
    const versions = db.sqlite.prepare(
      "SELECT id, state, value_json FROM cms_site_setting_versions WHERE setting_key = ? ORDER BY version_number"
    ).all("site.navigation").map((row) => ({ ...row }));
    assert.deepEqual(versions, [{
      id: "settings-draft",
      state: "draft",
      value_json: JSON.stringify({ items: [{ label: "Products", url: "/products" }] }),
    }]);
    assert.equal(
      db.sqlite.prepare("SELECT updated_at FROM cms_site_settings WHERE setting_key = ?")
        .get("site.navigation").updated_at,
      "2026-11-20T07:00:00.000Z",
    );
    assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS total FROM cms_audit_log").get().total, 0);
  } finally {
    db.close();
  }
});


function seedSettingsRevisionSQLite(db) {
  db.sqlite.prepare(
    "INSERT INTO cms_site_settings (setting_key, updated_at) VALUES (?, ?)"
  ).run("site.navigation", "2026-11-20T07:00:00.000Z");
  const insert = db.sqlite.prepare(
    "INSERT INTO cms_site_setting_versions (id, setting_key, version_number, state, value_json, created_at) VALUES (?, ?, ?, ?, ?, ?)"
  );
  insert.run(
    "settings-archived-revision", "site.navigation", 1, "archived",
    JSON.stringify({ items: [{ label: "Products", url: "/products" }] }),
    "2026-11-19T07:00:00.000Z"
  );
  insert.run(
    "settings-current-draft", "site.navigation", 2, "draft",
    JSON.stringify({ items: [{ label: "Services", url: "/services" }] }),
    "2026-11-20T07:00:00.000Z"
  );
}

function restoreSettingsRevisionSQLiteContext(db) {
  return adminContext(
    "/api/cms/admin/history",
    {
      entityType: "setting",
      entityKey: "site.navigation",
      versionId: "settings-archived-revision",
      expectedDraftId: "settings-current-draft",
      expectedDraftCreatedAt: "2026-11-20T07:00:00.000Z",
    },
    { ...adminConfig, DB: db },
  );
}

test("CMS settings revision restore rejects a concurrent draft timestamp change in real SQLite", async () => {
  const db = makeSQLiteD1();
  try {
    seedSettingsRevisionSQLite(db);
    db.beforeBatch = (sqlite) => {
      sqlite.prepare("UPDATE cms_site_setting_versions SET created_at = ? WHERE id = ?")
        .run("2026-11-21T07:00:00.000Z", "settings-current-draft");
    };

    const response = await restoreCmsRevision(restoreSettingsRevisionSQLiteContext(db));
    const result = await response.json();

    assert.equal(response.status, 409);
    assert.match(result.error, /changed in another session/i);
    const versions = db.sqlite.prepare(
      "SELECT id, state, created_at FROM cms_site_setting_versions WHERE setting_key = ? ORDER BY version_number"
    ).all("site.navigation").map((row) => ({ ...row }));
    assert.deepEqual(versions, [
      { id: "settings-archived-revision", state: "archived", created_at: "2026-11-19T07:00:00.000Z" },
      { id: "settings-current-draft", state: "draft", created_at: "2026-11-21T07:00:00.000Z" },
    ]);
    assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS total FROM cms_audit_log").get().total, 0);
  } finally {
    db.close();
  }
});

test("CMS settings revision restore rolls back the draft archive and replacement when its audit insert fails", async () => {
  const db = makeSQLiteD1();
  try {
    seedSettingsRevisionSQLite(db);
    db.beforeBatch = (sqlite) => {
      sqlite.exec(`
        CREATE TRIGGER fail_settings_revision_audit
        BEFORE INSERT ON cms_audit_log
        WHEN NEW.action = 'restore_revision_as_draft'
        BEGIN
          SELECT RAISE(ABORT, 'simulated revision audit storage failure');
        END;
      `);
    };

    const response = await restoreCmsRevision(restoreSettingsRevisionSQLiteContext(db));
    const result = await response.json();

    assert.equal(response.status, 500);
    assert.match(result.error, /Unable to restore this revision as a draft/i);
    const versions = db.sqlite.prepare(
      "SELECT id, state, created_at FROM cms_site_setting_versions WHERE setting_key = ? ORDER BY version_number"
    ).all("site.navigation").map((row) => ({ ...row }));
    assert.deepEqual(versions, [
      { id: "settings-archived-revision", state: "archived", created_at: "2026-11-19T07:00:00.000Z" },
      { id: "settings-current-draft", state: "draft", created_at: "2026-11-20T07:00:00.000Z" },
    ]);
    assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS total FROM cms_audit_log").get().total, 0);
  } finally {
    db.close();
  }
});


function seedRevisionRestoreSQLite(db, type) {
  const productContent = {
    slug: "chair-model",
    name: "Chair model",
    purchaseType: "cart",
  };
  if (type === "product") {
    db.sqlite.prepare(
      "INSERT INTO cms_products (id, product_slug) VALUES (?, ?)"
    ).run("product-id", "chair-model");
    const insert = db.sqlite.prepare(
      "INSERT INTO cms_product_versions (id, product_id, version_number, state, product_json, created_at) VALUES (?, 'product-id', ?, ?, ?, ?)"
    );
    insert.run("source-product-version", 2, "archived", JSON.stringify(productContent), "2026-11-19T07:00:00.000Z");
    insert.run("current-product-draft", 4, "draft", JSON.stringify({ ...productContent, name: "Current draft" }), "2026-11-20T07:00:00.000Z");
    return;
  }

  db.sqlite.prepare(
    "INSERT INTO cms_pages (id, page_key, title, route) VALUES (?, ?, ?, ?)"
  ).run("restore-page-id", "home", "Home", "/");
  const insert = db.sqlite.prepare(
    "INSERT INTO cms_page_versions (id, page_id, version_number, state, title, route, content_json, created_at) VALUES (?, 'restore-page-id', ?, ?, ?, ?, ?, ?)"
  );
  insert.run("source-page-version", 2, "archived", "Home", "/", JSON.stringify({ sections: [] }), "2026-11-19T07:00:00.000Z");
  insert.run("current-page-draft", 4, "draft", "Home", "/", JSON.stringify({ sections: [{ id: "current-section", type: "hero" }] }), "2026-11-20T07:00:00.000Z");
}

function revisionRestoreSQLiteContext(db, type) {
  return adminContext(
    "/api/cms/admin/history",
    {
      entityType: type,
      entityKey: type === "page" ? "home" : "chair-model",
      versionId: type === "page" ? "source-page-version" : "source-product-version",
      expectedDraftId: type === "page" ? "current-page-draft" : "current-product-draft",
      expectedDraftCreatedAt: "2026-11-20T07:00:00.000Z",
    },
    { ...adminConfig, DB: db },
  );
}

for (const type of ["page", "product"]) {
  test(`CMS ${type} revision restore rejects a concurrent draft change in real SQLite`, async () => {
    const db = makeSQLiteD1();
    try {
      seedRevisionRestoreSQLite(db, type);
      db.beforeBatch = (sqlite) => {
        const table = type === "page" ? "cms_page_versions" : "cms_product_versions";
        sqlite.prepare(`UPDATE ${table} SET created_at = ? WHERE id = ?`)
          .run("2026-11-21T07:00:00.000Z", type === "page" ? "current-page-draft" : "current-product-draft");
      };
      const response = await restoreCmsRevision(revisionRestoreSQLiteContext(db, type));
      assert.equal(response.status, 409);
      assert.match((await response.json()).error, /changed in another session/i);

      const table = type === "page" ? "cms_page_versions" : "cms_product_versions";
      const draftId = type === "page" ? "current-page-draft" : "current-product-draft";
      const draft = db.sqlite.prepare(`SELECT state, created_at FROM ${table} WHERE id = ?`).get(draftId);
      assert.equal(draft.state, "draft");
      assert.equal(draft.created_at, "2026-11-21T07:00:00.000Z");
      assert.equal(db.sqlite.prepare(`SELECT COUNT(*) AS total FROM ${table} WHERE state = 'draft'`).get().total, 1);
      assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS total FROM cms_audit_log").get().total, 0);
    } finally { db.close(); }
  });

  test(`CMS ${type} revision restore rolls back the draft archive and replacement when its audit insert fails in real SQLite`, async () => {
    const db = makeSQLiteD1();
    try {
      seedRevisionRestoreSQLite(db, type);
      db.sqlite.exec(`
        CREATE TRIGGER fail_revision_restore_audit
        BEFORE INSERT ON cms_audit_log
        WHEN NEW.action = 'restore_revision_as_draft'
        BEGIN SELECT RAISE(ABORT, 'simulated revision restore audit failure'); END;
      `);
      const response = await restoreCmsRevision(revisionRestoreSQLiteContext(db, type));
      assert.equal(response.status, 500);
      assert.match((await response.json()).error, /Unable to restore this revision/i);

      const table = type === "page" ? "cms_page_versions" : "cms_product_versions";
      const draftId = type === "page" ? "current-page-draft" : "current-product-draft";
      const draft = db.sqlite.prepare(`SELECT state, created_at FROM ${table} WHERE id = ?`).get(draftId);
      assert.equal(draft.state, "draft");
      assert.equal(draft.created_at, "2026-11-20T07:00:00.000Z");
      assert.equal(db.sqlite.prepare(`SELECT COUNT(*) AS total FROM ${table} WHERE state = 'draft'`).get().total, 1);
      assert.equal(db.sqlite.prepare(`SELECT COUNT(*) AS total FROM ${table} WHERE version_number = 5`).get().total, 0);
      assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS total FROM cms_audit_log").get().total, 0);
      if (type === "page") {
        const page = db.sqlite.prepare("SELECT title, route FROM cms_pages WHERE id = ?").get("restore-page-id");
        assert.equal(page.title, "Home");
        assert.equal(page.route, "/");
      }
    } finally { db.close(); }
  });
}


function productSaveSQLiteContext(db) {
  return adminContext(
    "/api/cms/admin/products",
    {
      product: {
        slug: "chair-model",
        name: "Updated chair model",
        purchaseType: "cart",
        requestFlow: "cart",
      },
      expectedDraftId: "current-product-draft",
      expectedDraftCreatedAt: "2026-11-20T07:00:00.000Z",
    },
    { ...adminConfig, DB: db },
  );
}

test("CMS product draft save rejects a concurrent timestamp change in real SQLite", async () => {
  const db = makeSQLiteD1();
  try {
    seedRevisionRestoreSQLite(db, "product");
    db.beforeBatch = (sqlite) => {
      sqlite.prepare("UPDATE cms_product_versions SET created_at = ? WHERE id = ?")
        .run("2026-11-21T07:00:00.000Z", "current-product-draft");
    };
    const response = await saveCmsProduct(productSaveSQLiteContext(db));
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /changed in another session/i);
    const draft = db.sqlite.prepare(
      "SELECT product_json, created_at, state FROM cms_product_versions WHERE id = ?"
    ).get("current-product-draft");
    assert.equal(draft.state, "draft");
    assert.equal(draft.created_at, "2026-11-21T07:00:00.000Z");
    assert.equal(JSON.parse(draft.product_json).name, "Current draft");
    assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS total FROM cms_audit_log").get().total, 0);
  } finally { db.close(); }
});

test("CMS product draft save rolls back its data and metadata when the audit insert fails in real SQLite", async () => {
  const db = makeSQLiteD1();
  try {
    seedRevisionRestoreSQLite(db, "product");
    const originalProduct = db.sqlite.prepare(
      "SELECT updated_at FROM cms_products WHERE id = ?"
    ).get("product-id").updated_at;
    db.sqlite.exec(`
      CREATE TRIGGER fail_product_save_audit
      BEFORE INSERT ON cms_audit_log
      WHEN NEW.action = 'update_draft'
      BEGIN SELECT RAISE(ABORT, 'simulated product audit failure'); END;
    `);
    const response = await saveCmsProduct(productSaveSQLiteContext(db));
    assert.equal(response.status, 500);
    assert.match((await response.json()).error, /Unable to save product draft/i);
    const draft = db.sqlite.prepare(
      "SELECT product_json, created_at, state FROM cms_product_versions WHERE id = ?"
    ).get("current-product-draft");
    assert.equal(draft.state, "draft");
    assert.equal(draft.created_at, "2026-11-20T07:00:00.000Z");
    assert.equal(JSON.parse(draft.product_json).name, "Current draft");
    assert.equal(
      db.sqlite.prepare("SELECT updated_at FROM cms_products WHERE id = ?").get("product-id").updated_at,
      originalProduct,
    );
    assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS total FROM cms_audit_log").get().total, 0);
  } finally { db.close(); }
});


test("CMS media archive rolls back its archive state when the audit insert fails in real SQLite", async () => {
  const db = makeSQLiteD1();
  try {
    seedMediaSQLite(db);
    db.sqlite.exec(`
      CREATE TRIGGER fail_media_archive_audit
      BEFORE INSERT ON cms_audit_log
      WHEN NEW.action = 'archive_media'
      BEGIN
        SELECT RAISE(ABORT, 'simulated media archive audit failure');
      END;
    `);
    const response = await archiveCmsMedia(mediaContext(
      "DELETE", "/api/cms/admin/media?id=media-test-id", undefined, db
    ));
    assert.equal(response.status, 500);
    assert.match((await response.json()).error, /Unable to remove this media item/i);
    assert.equal(
      db.sqlite.prepare("SELECT deleted_at FROM cms_media WHERE id = ?").get("media-test-id").deleted_at,
      null,
    );
    assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS total FROM cms_audit_log").get().total, 0);
  } finally { db.close(); }
});

test("CMS media restore rolls back its archive-state change when the audit insert fails in real SQLite", async () => {
  const db = makeSQLiteD1();
  try {
    seedMediaSQLite(db, { deletedAt: "2026-11-20T07:00:00.000Z" });
    db.sqlite.exec(`
      CREATE TRIGGER fail_media_restore_audit
      BEFORE INSERT ON cms_audit_log
      WHEN NEW.action = 'restore_media'
      BEGIN
        SELECT RAISE(ABORT, 'simulated media restore audit failure');
      END;
    `);
    const response = await updateCmsMedia(mediaContext(
      "PATCH", "/api/cms/admin/media?id=media-test-id", { action: "restore" }, db
    ));
    assert.equal(response.status, 500);
    assert.match((await response.json()).error, /Unable to restore this media item/i);
    assert.equal(
      db.sqlite.prepare("SELECT deleted_at FROM cms_media WHERE id = ?").get("media-test-id").deleted_at,
      "2026-11-20T07:00:00.000Z",
    );
    assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS total FROM cms_audit_log").get().total, 0);
  } finally { db.close(); }
});


test("CMS revision restore rejects an unsupported site-setting key before creating a draft", async () => {
  const batches = [];
  const db = {
    prepare(sql) {
      return {
        values: [],
        bind(...values) { this.values = values; return this; },
        async first() {
          if (sql.includes("FROM cms_site_settings WHERE setting_key = ?")) {
            return { id: "revision-check-1" };
          }
          if (sql.includes("FROM cms_site_setting_versions WHERE id = ? AND setting_key = ?")) {
            return {
              version_number: 1,
              content: JSON.stringify({ enabled: true }),
            };
          }
          return null;
        },
      };
    },
    async batch(statements) {
      batches.push(statements);
      return statements.map(() => ({ meta: { changes: 1 } }));
    },
  };

  const response = await restoreCmsRevision(adminContext(
    "/api/cms/admin/history",
    {
      entityType: "setting",
      entityKey: "revision-check-1",
      versionId: "archived-v1",
    },
    { ...adminConfig, DB: db },
  ));
  const result = await response.json();

  assert.equal(response.status, 400);
  assert.match(result.error, /CMS setting key is not supported/i);
  assert.equal(batches.length, 0);
});

test("CMS supported site-setting revision restore creates a new draft and preserves the archived source in real SQLite", async () => {
  const db = makeSQLiteD1();
  try {
    seedSettingsRevisionSQLite(db);
    const response = await restoreCmsRevision(restoreSettingsRevisionSQLiteContext(db));
    const result = await response.json();

    assert.equal(response.status, 201);
    assert.equal(result.ok, true);
    assert.equal(result.auditRecorded, true);
    assert.equal(result.version, 3);
    assert.equal(result.restoredFrom, 1);

    const versions = db.sqlite.prepare(
      "SELECT id, version_number, state, value_json FROM cms_site_setting_versions WHERE setting_key = ? ORDER BY version_number"
    ).all("site.navigation").map((row) => ({ ...row }));
    assert.equal(versions.length, 3);
    assert.deepEqual(versions.map(({ id, version_number, state }) => ({ id, version_number, state })), [
      { id: "settings-archived-revision", version_number: 1, state: "archived" },
      { id: "settings-current-draft", version_number: 2, state: "archived" },
      { id: result.draftId, version_number: 3, state: "draft" },
    ]);
    assert.deepEqual(JSON.parse(versions[2].value_json), {
      items: [{ label: "Products", url: "/products" }],
    });

    const audit = db.sqlite.prepare(
      "SELECT action, entity_type, entity_id, metadata_json FROM cms_audit_log"
    ).get();
    assert.equal(audit.action, "restore_revision_as_draft");
    assert.equal(audit.entity_type, "setting");
    assert.equal(audit.entity_id, "site.navigation");
    assert.deepEqual(JSON.parse(audit.metadata_json), { sourceVersion: 1, newVersion: 3 });
  } finally {
    db.close();
  }
});
