import { adminJson, requireAdmin } from "../../../_utils/admin-auth.js";
import { readBodyWithinLimit, readBytesWithinLimit } from "../../../_utils/read-body.js";
import { detectImageDimensions, detectImageMime } from "../../../_utils/image-validation.js";

function safeName(value) {
  return String(value || "upload").normalize("NFKD").replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(-100) || "upload";
}

function isAuditActionGuardFailure(error) {
  return typeof error?.message === "string" &&
    /NOT NULL constraint failed:\s*cms_audit_log\.action/i.test(error.message);
}

async function getMediaUsage(db, media) {
  const [pages, products, settings, pageCount, productCount, settingCount] = await Promise.all([
    db.prepare(`
      SELECT p.page_key AS key, COALESCE(v.title, p.title) AS title,
        v.content_json, v.version_number AS version, v.state, v.created_at
      FROM cms_page_versions v
      JOIN cms_pages p ON p.id = v.page_id
      WHERE instr(v.content_json, ?) > 0
      ORDER BY v.created_at DESC LIMIT 50
    `).bind(media.public_url).all(),
    db.prepare(`
      SELECT p.product_slug AS key,
        COALESCE(json_extract(v.product_json, '$.name'), p.product_slug) AS title,
        v.product_json, v.version_number AS version, v.state, v.created_at
      FROM cms_product_versions v
      JOIN cms_products p ON p.id = v.product_id
      WHERE instr(v.product_json, ?) > 0
      ORDER BY v.created_at DESC LIMIT 50
    `).bind(media.public_url).all(),
    db.prepare(`
      SELECT v.setting_key AS key, v.setting_key AS title,
        v.value_json, v.version_number AS version, v.state, v.created_at
      FROM cms_site_setting_versions v
      WHERE instr(v.value_json, ?) > 0
      ORDER BY v.created_at DESC LIMIT 50
    `).bind(media.public_url).all(),
    db.prepare("SELECT COUNT(*) AS total FROM cms_page_versions WHERE instr(content_json, ?) > 0").bind(media.public_url).first(),
    db.prepare("SELECT COUNT(*) AS total FROM cms_product_versions WHERE instr(product_json, ?) > 0").bind(media.public_url).first(),
    db.prepare("SELECT COUNT(*) AS total FROM cms_site_setting_versions WHERE instr(value_json, ?) > 0").bind(media.public_url).first(),
  ]);
  const productsWithImageLocations = (products.results || []).map((row) => {
    let product = null;
    try { product = JSON.parse(row.product_json || "{}"); } catch {}
    const references = [];
    const visit = (value, path = "$") => {
      if (typeof value === "string") {
        if (value === media.public_url) references.push(path);
        return;
      }
      if (Array.isArray(value)) {
        value.forEach((entry, index) => visit(entry, path + "[" + index + "]"));
        return;
      }
      if (value && typeof value === "object") {
        Object.entries(value).forEach(([key, entry]) => visit(entry, path + "." + key));
      }
    };
    visit(product);
    return { ...row, product_json: undefined, references };
  });
  const pagesWithImageLocations = (pages.results || []).map((row) => {
    let page = null;
    try { page = JSON.parse(row.content_json || "{}"); } catch {}
    const references = [];
    const visit = (value, path = "$") => {
      if (typeof value === "string") {
        if (value === media.public_url) references.push(path);
        return;
      }
      if (Array.isArray(value)) {
        value.forEach((entry, index) => visit(entry, path + "[" + index + "]"));
        return;
      }
      if (value && typeof value === "object") {
        Object.entries(value).forEach(([key, entry]) => visit(entry, path + "." + key));
      }
    };
    visit(page);
    return { ...row, content_json: undefined, references };
  });
  const settingsWithImageLocations = (settings.results || []).map((row) => {
    let value = null;
    try { value = JSON.parse(row.value_json || "null"); } catch {}
    const references = [];
    const visit = (entry, path = "$") => {
      if (typeof entry === "string") {
        if (entry === media.public_url) references.push(path);
        return;
      }
      if (Array.isArray(entry)) {
        entry.forEach((child, index) => visit(child, path + "[" + index + "]"));
        return;
      }
      if (entry && typeof entry === "object") {
        Object.entries(entry).forEach(([key, child]) => visit(child, path + "." + key));
      }
    };
    visit(value);
    return { ...row, value_json: undefined, references };
  });
  const groups = {
    pages: pagesWithImageLocations,
    products: productsWithImageLocations,
    settings: settingsWithImageLocations,
  };
  const counts = {
    pages: Number(pageCount?.total || 0),
    products: Number(productCount?.total || 0),
    settings: Number(settingCount?.total || 0),
  };
  return {
    groups,
    counts,
    total: counts.pages + counts.products + counts.settings,
    truncated: Object.keys(groups).some((key) => counts[key] > groups[key].length),
  };
}

export async function onRequestGet(context) {
  const auth = await requireAdmin(context);
  if (!auth.ok) return auth.response;
  if (!context.env.DB) return adminJson({ error: "CMS database is not configured." }, 503);
  const params = new URL(context.request.url).searchParams;
  const requestedId = params.get("id");
  if (requestedId) {
    try {
      const media = await context.env.DB.prepare(
        "SELECT id, storage_provider, object_key, public_url, original_file_name, mime_type, byte_size, width, height, alt_text, created_at, deleted_at FROM cms_media WHERE id=? AND (? = 1 OR deleted_at IS NULL)"
      ).bind(requestedId, params.get("includeDeleted") === "1" ? 1 : 0).first();
      if (!media) return adminJson({ error: "Media item not found." }, 404);
      let history = [];
      if (params.get("history") === "1") {
        const audit = await context.env.DB.prepare(`
          SELECT id, actor_email, action, metadata_json, created_at
          FROM cms_audit_log
          WHERE entity_type = 'media' AND entity_id = ?
          ORDER BY created_at DESC
          LIMIT 50
        `).bind(media.id).all();
        history = (audit.results || []).map((entry) => {
          let metadata = {};
          try { metadata = JSON.parse(entry.metadata_json || "{}"); } catch {}
          return { id: entry.id, actorEmail: entry.actor_email || null, action: entry.action, metadata, createdAt: entry.created_at };
        });
      }
      const usage = await getMediaUsage(context.env.DB, media);
      let storageCheck = null;
      if (params.get("checkStorage") === "1") {
        if (media.storage_provider !== "r2") {
          storageCheck = { status: "not-managed", checkedAt: new Date().toISOString(), detail: "This record is not stored in the configured CMS R2 bucket." };
        } else if (!context.env.CMS_MEDIA) {
          storageCheck = { status: "unavailable", checkedAt: new Date().toISOString(), detail: "The CMS R2 binding is not available; object existence could not be checked." };
        } else {
          try {
            const object = await context.env.CMS_MEDIA.head(media.object_key);
            storageCheck = object
              ? { status: "available", checkedAt: new Date().toISOString(), size: object.size, etag: object.etag || null }
              : { status: "missing", checkedAt: new Date().toISOString(), detail: "No object exists at the recorded R2 key." };
          } catch (storageError) {
            console.error("CMS media storage check failed", storageError);
            storageCheck = { status: "unavailable", checkedAt: new Date().toISOString(), detail: "CMS R2 could not confirm this object's status." };
          }
        }
      }
      return adminJson({ ok: true, media, usage, storageCheck, ...(params.get("history") === "1" ? { history } : {}) });
    } catch (error) {
      console.error("CMS media usage lookup failed", error);
      return adminJson({ error: "Unable to load image usage information." }, 500);
    }
  }
  if (params.get("reconcileOrphans") === "1") {
    if (!context.env.CMS_MEDIA) return adminJson({ error: "CMS R2 storage is unavailable; orphan objects cannot be inspected." }, 503);
    const cursor = params.get("cursor") || undefined;
    if (cursor && (cursor.length > 2048 || /[\u0000-\u001f\u007f]/.test(cursor))) {
      return adminJson({ error: "Invalid R2 listing cursor." }, 400);
    }
    try {
      const listing = await context.env.CMS_MEDIA.list({ prefix: "cms/", limit: 100, ...(cursor ? { cursor } : {}) });
      const objects = listing.objects || [];
      const known = await context.env.DB.prepare(
        "SELECT object_key FROM cms_media WHERE storage_provider='r2'"
      ).all();
      const knownKeys = new Set((known.results || []).map((row) => row.object_key));
      const orphanObjects = objects
        .filter((object) => !knownKeys.has(object.key))
        .map((object) => ({
          key: object.key,
          size: object.size,
          uploaded: object.uploaded || null,
          etag: object.etag || null,
        }));
      return adminJson({
        ok: true,
        prefix: "cms/",
        scanned: objects.length,
        orphanObjects,
        truncated: Boolean(listing.truncated),
        nextCursor: listing.truncated ? listing.cursor || null : null,
        note: "Read-only, bounded R2 listing. Results cover this batch only; continue to inspect later batches.",
      });
    } catch (error) {
      console.error("CMS R2 orphan reconciliation failed", error);
      return adminJson({ error: "Unable to inspect CMS R2 objects." }, 500);
    }
  }
  try {
    const includeDeleted = params.get("includeDeleted") === "1";
    let cursor = null;
    const cursorValue = params.get("cursor") || "";
    if (cursorValue) {
      if (cursorValue.length > 512) return adminJson({ error: "Invalid Media Library page cursor." }, 400);
      try { cursor = JSON.parse(cursorValue); } catch {
        return adminJson({ error: "Invalid Media Library page cursor." }, 400);
      }
      if (
        !cursor || typeof cursor !== "object" ||
        ![0, 1].includes(cursor.archived) ||
        (!includeDeleted && cursor.archived !== 0) ||
        typeof cursor.createdAt !== "string" || cursor.createdAt.length > 40 ||
        !Number.isFinite(Date.parse(cursor.createdAt)) ||
        typeof cursor.id !== "string" || !/^[A-Za-z0-9-]{1,80}$/.test(cursor.id)
      ) return adminJson({ error: "Invalid Media Library page cursor." }, 400);
    }
    const where = ["(? = 1 OR deleted_at IS NULL)"];
    const bindings = [includeDeleted ? 1 : 0];
    if (cursor) {
      where.push(`(
        CASE WHEN deleted_at IS NULL THEN 0 ELSE 1 END > ?
        OR (
          CASE WHEN deleted_at IS NULL THEN 0 ELSE 1 END = ?
          AND (created_at < ? OR (created_at = ? AND id < ?))
        )
      )`);
      bindings.push(cursor.archived, cursor.archived, cursor.createdAt, cursor.createdAt, cursor.id);
    }
    const rows = await context.env.DB.prepare(`
      SELECT
        id,
        storage_provider,
        object_key,
        public_url,
        original_file_name,
        mime_type,
        byte_size,
        width,
        height,
        alt_text,
        created_at,
        deleted_at
      FROM cms_media
      WHERE ${where.join(" AND ")}
      ORDER BY CASE WHEN deleted_at IS NULL THEN 0 ELSE 1 END, created_at DESC, id DESC
      LIMIT 101
    `).bind(...bindings).all();
    const allRows = rows.results || [];
    const hasMore = allRows.length > 100;
    const media = allRows.slice(0, 100);
    const last = media[media.length - 1];
    const nextCursor = hasMore && last
      ? JSON.stringify({
          archived: last.deleted_at ? 1 : 0,
          createdAt: last.created_at,
          id: last.id,
        })
      : null;
    return adminJson({
      ok: true,
      media,
      limit: 100,
      hasMore,
      nextCursor,
      storageReady: Boolean(context.env.CMS_MEDIA),
    });
  } catch (error) {
    console.error("CMS media list failed", error);
    return adminJson({ error: "Unable to load media library." }, 500);
  }
}
const MAX_MEDIA_FILE_BYTES = 12 * 1024 * 1024;
const MAX_MEDIA_BODY_BYTES = MAX_MEDIA_FILE_BYTES + 64 * 1024;

export async function onRequestPost(context) {
  const auth = await requireAdmin(context);
  if (!auth.ok) return auth.response;
  const { env, request } = context;
  if (!env.DB) return adminJson({ error: "CMS database is not configured." }, 503);
  if (!env.CMS_MEDIA) return adminJson({ error: "CMS media storage is not connected yet. Add the CMS_MEDIA R2 binding to the current Pages environment before uploading." }, 503);
  const multipartType = request.headers.get("content-type") || "";
  if (!multipartType.toLowerCase().startsWith("multipart/form-data;")) {
    return adminJson({ error: "Upload a multipart form." }, 400);
  }
  let bodyBytes;
  try { bodyBytes = await readBytesWithinLimit(request, MAX_MEDIA_BODY_BYTES); }
  catch { return adminJson({ error: "Upload a multipart form." }, 400); }
  if (bodyBytes === null) return adminJson({ error: "Upload must be 12 MB or smaller, including form data." }, 413);
  let form;
  try {
    form = await new Response(bodyBytes, { headers: { "Content-Type": multipartType } }).formData();
  } catch { return adminJson({ error: "Upload a multipart form." }, 400); }
  const file = form.get("file");
  if (!file || typeof file.arrayBuffer !== "function") return adminJson({ error: "Choose an image file." }, 400);
  if (file.size <= 0) return adminJson({ error: "The selected image is empty." }, 400);
  if (file.size > MAX_MEDIA_FILE_BYTES) return adminJson({ error: "Image must be 12 MB or smaller." }, 413);
  const originalFileName = String(file.name || "").trim();
  if (!originalFileName || originalFileName.length > 255 || /[\/\\\x00-\x1f\x7f]/.test(originalFileName)) {
    return adminJson({ error: "Original filename must be 1–255 characters and cannot contain path separators or control characters." }, 400);
  }
  let bytes;
  try { bytes = new Uint8Array(await file.arrayBuffer()); }
  catch { return adminJson({ error: "Unable to read the selected image." }, 400); }
  const contentType = detectImageMime(bytes);
  if (!contentType) return adminJson({ error: "Unsupported image format. Upload a valid JPEG, PNG, GIF or WebP image. SVG and other active or unverified formats are not accepted." }, 415);
  const dimensions = detectImageDimensions(bytes, contentType);
  const declaredType = String(file.type || "").toLowerCase();
  if (declaredType && declaredType !== contentType && !(declaredType === "image/jpg" && contentType === "image/jpeg")) {
    return adminJson({ error: "The file contents do not match the selected image type." }, 415);
  }
  const id = crypto.randomUUID(), key = `cms/${new Date().toISOString().slice(0,10)}/${id}-${safeName(originalFileName)}`;
  let objectStored = false;
  let databaseBatchStarted = false;
  let databaseBatchCompleted = false;
  let databaseRecordCreated = false;
  try {
    await env.CMS_MEDIA.put(key, bytes, { httpMetadata: { contentType, cacheControl: "public, max-age=31536000, immutable" } });
    objectStored = true;
    const publicBase = String(env.CMS_MEDIA_PUBLIC_BASE || "").replace(/\/$/, "");
    if (!publicBase) {
      await env.CMS_MEDIA.delete(key);
      return adminJson({ error: "Set CMS_MEDIA_PUBLIC_BASE to the public URL of the configured CMS R2 bucket before uploading." }, 503);
    }
    const url = `${publicBase}/${key.split("/").map(encodeURIComponent).join("/")}`;
    const alt = String(form.get("altText") || "").slice(0,300);
    // A transport error after sending the D1 batch leaves its commit outcome unknown.
    // Retain the R2 object rather than risk breaking a media row that may have committed.
    databaseBatchStarted = true;
    const uploadResults = await env.DB.batch([
      env.DB.prepare("INSERT INTO cms_media (id,storage_provider,object_key,public_url,original_file_name,mime_type,byte_size,width,height,alt_text,uploaded_by) VALUES (?,'r2',?,?,?,?,?,?,?,?,?)")
        .bind(id,key,url,originalFileName,contentType,file.size,dimensions?.width || null,dimensions?.height || null,alt,auth.email || null),
      env.DB.prepare(`
        INSERT INTO cms_audit_log (id, actor_email, action, entity_type, entity_id, metadata_json)
        SELECT ?, ?, CASE WHEN changes() = 1 THEN 'upload_media' END, 'media', ?, ?
      `).bind(
        crypto.randomUUID(),
        auth.email || null,
        id,
        JSON.stringify({
          objectKey: key,
          publicUrl: url,
          originalFileName,
          mimeType: contentType,
          byteSize: file.size,
          width: dimensions?.width || null,
          height: dimensions?.height || null,
          uploadedAt: new Date().toISOString(),
        }),
      ),
    ]);
    databaseBatchCompleted = true;
    databaseRecordCreated = Number(uploadResults?.[0]?.meta?.changes || 0) === 1;
    if (!databaseRecordCreated) {
      throw new Error("Media database record was not created.");
    }
    if (Number(uploadResults?.[1]?.meta?.changes || 0) !== 1) {
      console.error("CMS media upload audit event was not recorded", { mediaId: id });
      return adminJson({
        error: "The image was stored but its audit event could not be confirmed. Refresh the Media Library before retrying the upload.",
        mediaId: id,
      }, 500);
    }
    return adminJson({ ok: true, auditRecorded: true, media: { id, object_key:key, public_url:url, original_file_name:originalFileName, mime_type:contentType, byte_size:file.size, width:dimensions?.width || null, height:dimensions?.height || null, alt_text:alt } }, 201);
  } catch (error) {
    console.error("CMS media upload failed", error);
    const databaseOutcomeKnownWithoutRecord = databaseBatchCompleted && !databaseRecordCreated;
    if (objectStored && (!databaseBatchStarted || databaseOutcomeKnownWithoutRecord)) {
      try { await env.CMS_MEDIA.delete(key); }
      catch (cleanupError) {
        console.error("CMS media upload cleanup failed", { mediaId: id, cleanupError });
      }
    } else if (objectStored && databaseBatchStarted && !databaseBatchCompleted) {
      console.error("CMS media upload has an ambiguous D1 batch outcome; preserving the R2 object for reconciliation", { mediaId: id, objectKey: key });
      return adminJson({
        error: "The database result could not be confirmed. The uploaded object was retained to avoid breaking a possibly saved media record. Refresh the Media Library and inspect the item before retrying.",
        mediaId: id,
        outcome: "ambiguous",
      }, 500);
    }
    return adminJson({ error: "Unable to store this image in CMS media storage." }, 500);
  }
}
export async function onRequestPatch(context) {
  const auth = await requireAdmin(context);
  if (!auth.ok) return auth.response;
  const { env, request } = context;
  if (!env.DB) return adminJson({ error: "CMS database is not configured." }, 503);
  const id = new URL(request.url).searchParams.get("id");
  if (!id) return adminJson({ error: "Media ID is required." }, 400);
  if (!(request.headers.get("content-type") || "").toLowerCase().includes("application/json")) {
    return adminJson({ error: "Send JSON data." }, 415);
  }
  let body;
  try {
    const raw = await readBodyWithinLimit(request, 4096);
    if (raw === null) return adminJson({ error: "Media metadata request is too large." }, 413);
    body = JSON.parse(raw);
  } catch { return adminJson({ error: "Send valid JSON." }, 400); }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return adminJson({ error: "Send a valid media action object." }, 400);
  }
  if (body.action === "restore") {
    let restoreSnapshot = null;
    try {
      const row = await env.DB.prepare(
        "SELECT id, storage_provider, object_key FROM cms_media WHERE id=? AND deleted_at IS NOT NULL"
      ).bind(id).first();
      if (!row) return adminJson({ error: "Archived media item not found." }, 404);
      restoreSnapshot = { id: row.id };
      if (row.storage_provider === "r2") {
        if (!env.CMS_MEDIA) return adminJson({ error: "CMS R2 storage is unavailable. The media item remains archived." }, 503);
        const object = await env.CMS_MEDIA.head(row.object_key);
        if (!object) return adminJson({ error: "The stored image is missing from CMS R2. It cannot be restored." }, 409);
      }
      const restoredAt = new Date().toISOString();
      const restoreResults = await env.DB.batch([
        env.DB.prepare(
          "UPDATE cms_media SET deleted_at=NULL WHERE id=? AND deleted_at IS NOT NULL"
        ).bind(id),
        env.DB.prepare(`
          INSERT INTO cms_audit_log (id, actor_email, action, entity_type, entity_id, metadata_json)
          SELECT ?, ?, CASE WHEN changes() = 1 THEN 'restore_media' END, 'media', ?, ?
        `).bind(
          crypto.randomUUID(), auth.email || null, id,
          JSON.stringify({ objectKey: row.object_key, restoredAt })
        ),
      ]);
      if (Number(restoreResults?.[0]?.meta?.changes || 0) !== 1) {
        return adminJson({ error: "This media item is no longer archived." }, 409);
      }
      if (Number(restoreResults?.[1]?.meta?.changes || 0) !== 1) {
        return adminJson({ error: "The media restore audit record could not be confirmed. Reload the Media Library and inspect this item before retrying." }, 500);
      }
      return adminJson({ ok: true, restored: true, auditRecorded: true });
    } catch (error) {
      console.error("CMS media restore failed", error);
      if (restoreSnapshot && isAuditActionGuardFailure(error)) {
        try {
          const latest = await env.DB.prepare(
            "SELECT id, deleted_at FROM cms_media WHERE id=?"
          ).bind(restoreSnapshot.id).first();
          if (!latest || latest.deleted_at === null) {
            return adminJson({ error: "This media item changed in another session. Reload the Media Library before retrying." }, 409);
          }
        } catch (verificationError) {
          console.error("CMS media restore conflict verification failed", verificationError);
        }
      }
      return adminJson({ error: "Unable to restore this media item." }, 500);
    }
  }
  const updates = [];
  const values = [];
  if (Object.prototype.hasOwnProperty.call(body, "altText")) {
    if (typeof body.altText !== "string" || body.altText.length > 300) {
      return adminJson({ error: "Alt text must be a string of 300 characters or fewer." }, 400);
    }
    updates.push("alt_text=?");
    values.push(body.altText.trim());
  }
  if (Object.prototype.hasOwnProperty.call(body, "originalFileName")) {
    if (typeof body.originalFileName !== "string" || !body.originalFileName.trim() || body.originalFileName.length > 255 || /[\/\\\x00-\x1f\x7f]/.test(body.originalFileName)) {
      return adminJson({ error: "Original filename must be 1–255 characters and cannot contain path separators or control characters." }, 400);
    }
    updates.push("original_file_name=?");
    values.push(body.originalFileName.trim());
  }
  if (!updates.length) return adminJson({ error: "Provide at least one supported metadata field." }, 400);
  let metadataSnapshot = null;
  try {
    const previous = await env.DB.prepare(
      "SELECT id, original_file_name, alt_text FROM cms_media WHERE id=? AND deleted_at IS NULL"
    ).bind(id).first();
    if (!previous) return adminJson({ error: "Media item not found." }, 404);
    metadataSnapshot = {
      id: previous.id,
      originalFileName: previous.original_file_name,
      altText: previous.alt_text,
    };
    const nextValues = {
      original_file_name: Object.prototype.hasOwnProperty.call(body, "originalFileName") ? body.originalFileName.trim() : previous.original_file_name,
      alt_text: Object.prototype.hasOwnProperty.call(body, "altText") ? body.altText.trim() : previous.alt_text,
    };
    const changes = {};
    for (const field of ["original_file_name", "alt_text"]) {
      if (previous[field] !== nextValues[field]) {
        changes[field] = { before: previous[field], after: nextValues[field] };
      }
    }
    if (Object.keys(changes).length) {
      const statements = [
        env.DB.prepare(`UPDATE cms_media SET ${updates.join(", ")} WHERE id=? AND deleted_at IS NULL AND original_file_name IS ? AND alt_text IS ?`)
          .bind(...values, id, previous.original_file_name, previous.alt_text),
        env.DB.prepare(`
          INSERT INTO cms_audit_log (id, actor_email, action, entity_type, entity_id, metadata_json)
          SELECT ?, ?, CASE WHEN changes() = 1 THEN 'update_media_metadata' END, 'media', ?, ?
        `).bind(crypto.randomUUID(), auth.email || null, id, JSON.stringify({ changes })),
      ];
      const results = await env.DB.batch(statements);
      if (Number(results?.[0]?.meta?.changes || 0) !== 1) {
        return adminJson({ error: "This media metadata changed in another session. Reload the item before saving again." }, 409);
      }
      if (Number(results?.[1]?.meta?.changes || 0) !== 1) {
        return adminJson({ error: "The media metadata audit record could not be confirmed. The metadata may have been updated; reload the Media Library before retrying." }, 500);
      }
    }
    const media = await env.DB.prepare(
      "SELECT id, storage_provider, object_key, public_url, original_file_name, mime_type, byte_size, width, height, alt_text, created_at, deleted_at FROM cms_media WHERE id=? AND deleted_at IS NULL"
    ).bind(id).first();
    return adminJson({ ok: true, media, changed: Object.keys(changes).length > 0 });
  } catch (error) {
    console.error("CMS media metadata update failed", error);
    if (metadataSnapshot && isAuditActionGuardFailure(error)) {
      try {
        const latest = await env.DB.prepare(
          "SELECT id, original_file_name, alt_text, deleted_at FROM cms_media WHERE id=?"
        ).bind(metadataSnapshot.id).first();
        if (
          !latest ||
          latest.deleted_at !== null ||
          latest.original_file_name !== metadataSnapshot.originalFileName ||
          latest.alt_text !== metadataSnapshot.altText
        ) {
          return adminJson({ error: "This media item changed in another session. Reload the Media Library before saving metadata again." }, 409);
        }
      } catch (verificationError) {
        console.error("CMS media metadata conflict verification failed", verificationError);
      }
    }
    return adminJson({ error: "Unable to update image metadata." }, 500);
  }
}

export async function onRequestDelete(context) {
  const auth = await requireAdmin(context);
  if (!auth.ok) return auth.response;
  const { env, request } = context;
  if (!env.DB) return adminJson({ error: "CMS database is not configured." }, 503);
  const id = new URL(request.url).searchParams.get("id");
  if (!id) return adminJson({ error: "Media ID is required." }, 400);
  let archiveSnapshot = null;
  try {
    const row = await env.DB.prepare("SELECT id, storage_provider, object_key, public_url FROM cms_media WHERE id=? AND deleted_at IS NULL").bind(id).first();
    if (!row) return adminJson({ error: "Media item not found." }, 404);
    archiveSnapshot = { id: row.id, publicUrl: row.public_url };
    const usage = await getMediaUsage(env.DB, row);
    if (usage.total > 0) {
      return adminJson({
        error: "This image is referenced by saved CMS content or revision history. Replace those references first; the media file has been kept.",
        usage,
      }, 409);
    }
    const deletedAt = new Date().toISOString();
    const archiveResults = await env.DB.batch([
      env.DB.prepare(`
        UPDATE cms_media SET deleted_at=?
        WHERE id=? AND deleted_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM cms_page_versions WHERE instr(content_json, ?) > 0)
          AND NOT EXISTS (SELECT 1 FROM cms_product_versions WHERE instr(product_json, ?) > 0)
          AND NOT EXISTS (SELECT 1 FROM cms_site_setting_versions WHERE instr(value_json, ?) > 0)
      `).bind(deletedAt, id, row.public_url, row.public_url, row.public_url),
      env.DB.prepare(`
        INSERT INTO cms_audit_log (id, actor_email, action, entity_type, entity_id, metadata_json)
        SELECT ?, ?, CASE WHEN changes() = 1 THEN 'archive_media' END, 'media', ?, ?
      `).bind(
        crypto.randomUUID(), auth.email || null, id,
        JSON.stringify({ storageProvider: row.storage_provider, objectKey: row.object_key, publicUrl: row.public_url, archivedAt: deletedAt })
      ),
    ]);
    if (Number(archiveResults?.[0]?.meta?.changes || 0) !== 1) {
      const latestUsage = await getMediaUsage(env.DB, row);
      if (latestUsage.total > 0) {
        return adminJson({
          error: "This image became referenced by saved CMS content or revision history. The media file has been kept.",
          usage: latestUsage,
        }, 409);
      }
      return adminJson({ error: "This media item has already been removed or changed." }, 409);
    }
    if (Number(archiveResults?.[1]?.meta?.changes || 0) !== 1) {
      return adminJson({ error: "The media archive audit record could not be confirmed. Reload the Media Library and inspect this item before retrying." }, 500);
    }
    // Keep the R2 object during the recovery window. The database record is
    // hidden from the active library but can be restored without re-uploading.
    return adminJson({ ok: true, auditRecorded: true });
  } catch (error) {
    console.error("CMS media delete failed", error);
    if (archiveSnapshot && isAuditActionGuardFailure(error)) {
      try {
        const latest = await env.DB.prepare(
          "SELECT id, deleted_at FROM cms_media WHERE id=?"
        ).bind(archiveSnapshot.id).first();
        const latestUsage = await getMediaUsage(env.DB, { public_url: archiveSnapshot.publicUrl });
        if (
          !latest ||
          latest.deleted_at !== null ||
          latestUsage.total > 0
        ) {
          return adminJson({
            error: latestUsage.total > 0
              ? "This image became referenced by saved CMS content or revision history. The media file has been kept."
              : "This media item changed in another session. Reload the Media Library before retrying.",
            ...(latestUsage.total > 0 ? { usage: latestUsage } : {}),
          }, 409);
        }
      } catch (verificationError) {
        console.error("CMS media archive conflict verification failed", verificationError);
      }
    }
    return adminJson({ error: "Unable to remove this media item." }, 500);
  }
}
