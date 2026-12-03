import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("Production CMS migration pair preserves request data and supplies page metadata", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("PRAGMA foreign_keys = ON");
    db.exec(read("../migrations/0001_create_requests.sql"));
    db.prepare(`INSERT INTO requests
      (id, reference, request_type, customer_name, phone, email, message)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
        "request-1", "TEST-REF-1", "service", "Synthetic Test",
        "0100000000", "synthetic@example.invalid", "Migration fixture"
      );
    db.exec(`CREATE TABLE d1_migrations (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL,
      applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`);
    db.prepare("INSERT INTO d1_migrations(id, name) VALUES(1, ?)").run("0001_create_requests.sql");

    const before = db.prepare("SELECT * FROM requests ORDER BY id").all();
    db.exec(read("../migrations-production/0002_production_cms_foundation.sql"));

    db.prepare("INSERT INTO cms_pages(id,page_key,title,route) VALUES(?,?,?,?)")
      .run("page-home", "home", "Home", "/");
    db.prepare(`INSERT INTO cms_page_versions
      (id,page_id,version_number,state,content_json)
      VALUES(?,?,1,'published','{}')`).run("version-home", "page-home");

    db.exec(read("../migrations-production/0003_production_page_metadata.sql"));
    db.exec(read("../migrations-production/0004_production_page_section_recovery.sql"));

    const metadata = db.prepare(
      "SELECT title, route FROM cms_page_versions WHERE id = ?"
    ).get("version-home");
    assert.equal(metadata.title, "Home");
    assert.equal(metadata.route, "/");

    const after = db.prepare("SELECT * FROM requests ORDER BY id").all();
    assert.deepEqual(after, before, "existing customer request rows must remain unchanged");

    const expectedTables = [
      "cms_pages", "cms_page_versions", "cms_products", "cms_product_versions",
      "cms_media", "cms_site_settings", "cms_site_setting_versions", "cms_audit_log",
      "cms_page_section_recovery"
    ];
    const tableRows = db.prepare(
      "SELECT name FROM sqlite_master WHERE type='table'"
    ).all().map((row) => row.name);
    for (const table of expectedTables) assert.ok(tableRows.includes(table), `missing ${table}`);

    assert.equal(db.prepare(
      "SELECT COUNT(*) AS count FROM cms_page_versions WHERE title IS NULL OR route IS NULL"
    ).get().count, 0);
    assert.equal(db.prepare(
      "SELECT COUNT(*) AS count FROM sqlite_master WHERE type='index' AND name='idx_cms_page_versions_route_state'"
    ).get().count, 1);
    assert.equal(db.prepare(
      "SELECT COUNT(*) AS count FROM sqlite_master WHERE type='index' AND name='idx_cms_page_section_recovery_page_status'"
    ).get().count, 1);
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
    assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    const ledger = db.prepare("SELECT id, name FROM d1_migrations ORDER BY id").all();
    assert.equal(ledger.length, 1);
    assert.equal(ledger[0].id, 1);
    assert.equal(ledger[0].name, "0001_create_requests.sql",
      "the test must not pretend the standalone SQL scripts are already ledgered");
  } finally {
    db.close();
  }
});
