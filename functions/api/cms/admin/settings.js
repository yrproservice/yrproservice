import { validateSiteSetting } from "../../../_utils/cms-settings-validation.js";
import { adminJson, requireAdmin } from "../../../_utils/admin-auth.js";
import { readBodyWithinLimit } from "../../../_utils/read-body.js";

const KEY = /^[a-z0-9][a-z0-9._-]{1,79}$/;
export async function onRequestGet(context) {
  const auth = await requireAdmin(context);
  if (!auth.ok) return auth.response;
  if (!context.env.DB) return adminJson({ error: "CMS database is not configured." }, 503);
  try {
    const rows = await context.env.DB.prepare(`
      SELECT s.setting_key, d.id AS draft_id, d.version_number AS draft_version, d.created_at AS draft_created_at, d.value_json AS draft_value,
        p.version_number AS published_version, p.value_json AS published_value
      FROM cms_site_settings s
      LEFT JOIN cms_site_setting_versions d ON d.setting_key=s.setting_key AND d.state='draft'
      LEFT JOIN cms_site_setting_versions p ON p.id=s.published_version_id
      ORDER BY s.setting_key
    `).all();
    return adminJson({ ok: true, settings: rows.results || [] });
  } catch (error) {
    console.error("CMS settings list failed", error);
    return adminJson({ error: "Unable to load CMS settings." }, 500);
  }
}
export async function onRequestPost(context) {
  const auth = await requireAdmin(context);
  if (!auth.ok) return auth.response;
  if (!context.env.DB) return adminJson({ error: "CMS database is not configured." }, 503);
  if (!(context.request.headers.get("content-type") || "").toLowerCase().includes("application/json")) {
    return adminJson({ error: "Submit JSON data." }, 415);
  }
  let body;
  try {
    const raw = await readBodyWithinLimit(context.request, 60000);
    if (raw === null) return adminJson({ error: "Setting data is too large." }, 413);
    body = JSON.parse(raw);
  } catch { return adminJson({ error: "Invalid JSON body." }, 400); }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return adminJson({ error: "Invalid JSON body." }, 400);
  }
  const key = typeof body.key === "string" ? body.key.trim() : "";
  if (!KEY.test(key) || !Object.prototype.hasOwnProperty.call(body || {}, "value")) return adminJson({ error: "A valid setting key and value are required." }, 400);
  const validationError = validateSiteSetting(key, body.value);
  if (validationError) return adminJson({ error: validationError }, 400);
  const json = JSON.stringify(body.value);
  if (new TextEncoder().encode(json).byteLength > 50000) return adminJson({ error: "Setting value is too large." }, 413);
  let conflictSnapshot = null;
  try {
    const db = context.env.DB, now = new Date().toISOString(), actor = auth.email || null;
    if (!Object.prototype.hasOwnProperty.call(body, "expectedDraftId")) {
      return adminJson({ error: "Reload the settings list before saving; the current draft version was not supplied." }, 409);
    }
    const expectedDraftId = typeof body.expectedDraftId === "string" && body.expectedDraftId
      ? body.expectedDraftId.slice(0, 80)
      : null;
    if (!Object.prototype.hasOwnProperty.call(body, "expectedDraftCreatedAt")) {
      return adminJson({ error: "Reload the settings list before saving; the current draft timestamp was not supplied." }, 409);
    }
    const expectedDraftCreatedAt = typeof body.expectedDraftCreatedAt === "string" && body.expectedDraftCreatedAt
      ? body.expectedDraftCreatedAt.slice(0, 64)
      : null;
    if (expectedDraftId && !expectedDraftCreatedAt) {
      return adminJson({ error: "Reload the settings list before saving; the current draft snapshot is incomplete." }, 409);
    }
    conflictSnapshot = { key, expectedDraftId, expectedDraftCreatedAt };
    const draft = await db.prepare("SELECT id, version_number, created_at FROM cms_site_setting_versions WHERE setting_key=? AND state='draft'").bind(key).first();
    if ((draft?.id || null) !== expectedDraftId || (draft?.created_at || null) !== expectedDraftCreatedAt) {
      return adminJson({ error: "This setting draft changed in another session. Reload the setting before saving again." }, 409);
    }
    const latest = await db.prepare("SELECT COALESCE(MAX(version_number),0) AS version FROM cms_site_setting_versions WHERE setting_key=?").bind(key).first();
    const version = Number(latest?.version || 0) + 1, id = crypto.randomUUID();
    const statements = [
      db.prepare("INSERT OR IGNORE INTO cms_site_settings (setting_key, updated_at) VALUES (?, ?)").bind(key, now)
    ];
    // The guard statement and following INSERT execute in one D1 batch.
    // If a draft was expected, archive only that exact active draft. If none
    // was expected, the no-op UPDATE must find no active draft. The INSERT
    // proceeds only when that guard affected exactly one (or zero) rows.
    if (expectedDraftId) {
      statements.push(
        db.prepare("UPDATE cms_site_setting_versions SET state='archived' WHERE id=? AND setting_key=? AND state='draft' AND created_at=?")
          .bind(expectedDraftId, key, expectedDraftCreatedAt)
      );
    } else {
      statements.push(
        db.prepare("UPDATE cms_site_setting_versions SET state=state WHERE setting_key=? AND state='draft'")
          .bind(key)
      );
    }
    statements.push(
      db.prepare(`
        INSERT INTO cms_site_setting_versions
          (id,setting_key,version_number,state,value_json,created_by,change_note)
        SELECT ?, ?, ?, 'draft', ?, ?, ?
        WHERE changes() = ?
      `).bind(
        id, key, version, json, actor,
        (typeof body.changeNote === "string" ? body.changeNote.trim().slice(0, 240) : "") ||
          (draft ? "Updated settings draft" : "New settings draft"),
        expectedDraftId ? 1 : 0
      ),
      db.prepare("UPDATE cms_site_settings SET updated_at=? WHERE setting_key=? AND changes()=1").bind(now,key),
      db.prepare(`
        INSERT INTO cms_audit_log (id,actor_email,action,entity_type,entity_id,metadata_json)
        SELECT ?, ?, CASE WHEN changes() = 1 THEN 'save_draft' END, 'setting', ?, ?
      `).bind(
        crypto.randomUUID(), actor, key,
        JSON.stringify({ version, previousDraftVersion: draft?.version_number ?? null })
      )
    );
    const results = await db.batch(statements);
    if (Number(results?.[2]?.meta?.changes || 0) !== 1) {
      return adminJson({ error: "This setting draft changed in another session. Reload the setting before saving again." }, 409);
    }
    if (Number(results?.[3]?.meta?.changes || 0) !== 1) {
      return adminJson({ error: "The settings record timestamp update could not be confirmed. Reload the setting and inspect its current draft before retrying." }, 500);
    }
    if (Number(results?.[4]?.meta?.changes || 0) !== 1) {
      return adminJson({ error: "The settings draft may have been saved, but its audit record could not be confirmed. Reload the setting and inspect its current draft before retrying." }, 500);
    }
    return adminJson({ ok: true, auditRecorded: true, draftId: id, version }, 201);
  } catch (error) {
    console.error("CMS settings save failed", error);
    if (
      conflictSnapshot &&
      typeof error?.message === "string" &&
      /NOT NULL constraint failed:\s*cms_audit_log\.action/i.test(error.message)
    ) {
      try {
        const latest = await context.env.DB.prepare(
          "SELECT id, created_at FROM cms_site_setting_versions WHERE setting_key=? AND state='draft' LIMIT 1"
        ).bind(conflictSnapshot.key).first();
        if (
          (latest?.id || null) !== conflictSnapshot.expectedDraftId ||
          (latest?.created_at || null) !== conflictSnapshot.expectedDraftCreatedAt
        ) {
          return adminJson({ error: "This setting draft changed in another session. Reload the setting before saving again." }, 409);
        }
      } catch (verificationError) {
        console.error("CMS settings conflict verification failed", verificationError);
      }
    }
    return adminJson({ error: "Unable to save settings draft." }, 500);
  }
}
