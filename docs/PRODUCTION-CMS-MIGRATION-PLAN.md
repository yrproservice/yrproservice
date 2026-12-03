# Production CMS migration plan

Status (updated 3 Dec 2026): the latest read-only Production D1 inspection found `0001_create_requests.sql`, `0002_production_cms_foundation.sql`, and `0003_production_page_metadata.sql` in `d1_migrations`. The `cms_page_section_recovery` table and its index match `0004_production_page_section_recovery.sql`, but `0004` is intentionally not recorded in the migration ledger; **do not insert a ledger row or replay `0004`**. The Production request-rate-limit tables and indexes were separately created by direct DDL and verified; see [Production request-rate-limit repair](#production-request-rate-limit-repair). This status supersedes the earlier historical baseline below.

## Scope
This directory contains three Production-only CMS schema migrations:
1. `0002_production_cms_foundation.sql` — CMS page, product, media, settings and audit tables.
2. `0003_production_page_metadata.sql` — page-version title/route columns, current-metadata backfill and route/state index.
3. `0004_production_page_section_recovery.sql` — persistent CMS removed-section recovery table and page/status index.

These files are deliberately outside `migrations/`. Do not point Preview workflows or generic Wrangler migration commands at this directory. Do not move these files into the shared migration directory.

Historical baseline: an earlier Production snapshot contained only `0001_create_requests.sql`. That observation was superseded by the 3 Dec 2026 read-only inspection recorded at the top of this document. Reconfirm live schema and migration history immediately before any future CMS migration execution; this document is not a substitute for that check.

## Production request-rate-limit repair

On 3 Dec 2026, the Production public request and tracking handlers were returning a 503 when their rate-limit checks attempted to access missing D1 tables. The exact response from `functions/api/requests.js` is emitted when `checkSubmissionRateLimit` throws.

The user verified the Production database identity before applying the repair:
- Database: `yr-proservice-db`
- UUID: `9bf690db-a74b-43e9-8c38-cc8bab18a9f1`
- Region: APAC

The following six schema objects were absent in the initial read-only `sqlite_master` query and were then created directly with a remote D1 SQL command:
- `request_submission_attempts`
- `request_tracking_attempts`
- `idx_request_submission_ip_time`
- `idx_request_submission_email_time`
- `idx_request_tracking_ip_time`
- `idx_request_tracking_email_time`

A subsequent read-only `sqlite_master` query returned all six objects with definitions matching `migrations/0008_request_rate_limits.sql`. The verification query reported `rows_written: 0` and `changed_db: false`. No customer request rows were modified by the schema statements.

This was a direct DDL repair, not an execution through Wrangler's migration runner. Do not assume it created a `d1_migrations` ledger entry; inspect the live ledger before any future migration reconciliation. Do not replay `0008` blindly: the objects already exist. The migration's old header and the historical statement below that it was Preview-only are no longer an accurate description of the live Production schema.

After the repair, read-only GET requests to both `/api/requests` and `/api/track` returned HTTP 405 with the handlers' expected `Method not allowed.` JSON response. This confirms both routes are responding, but does not prove a valid POST submission or tracking lookup succeeds. No synthetic customer request was submitted. A genuine customer submission is still required to confirm the end-to-end POST path.

## Excluded migrations
- `0004_request_status_history.sql`: shared migration for the separate request lifecycle feature; distinct from `migrations-production/0004_production_page_section_recovery.sql`.
- `migrations-production/0004_production_page_section_recovery.sql`: Production CMS section-recovery companion migration, part of this plan.
- `0005_page_section_recovery.sql`: Preview-only section recovery migration.
- `0006_customer_request_access.sql` and `0007_customer_request_session_email.sql`: customer email-code/session feature; 0007 depends on 0006.
- `0008_request_rate_limits.sql`: its schema is now present in both Preview (per the original guarded migration) and Production (by the separately documented direct DDL repair above). It is not part of the Production CMS migration pair.

## Read-only Production D1 preflight commands

Run these from the repository root in PowerShell only after confirming the Cloudflare account context. Both commands below use `SELECT` only; they do not apply migrations, create objects, change the migration ledger, or read customer request contents.

First inspect the CMS-related schema objects and the migration-ledger table definition:

```powershell
npx wrangler d1 execute yr-proservice-db --remote --command "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name LIKE 'cms_%' OR name IN ('d1_migrations', 'request_submission_attempts', 'request_tracking_attempts', 'idx_request_submission_ip_time', 'idx_request_submission_email_time', 'idx_request_tracking_ip_time', 'idx_request_tracking_email_time') ORDER BY type, name; SELECT name, type FROM sqlite_master WHERE name = 'd1_migrations'; SELECT cid, name, type, dflt_value, pk FROM pragma_table_info('d1_migrations') ORDER BY cid;"
```

If the result confirms that `d1_migrations` exists and exposes a `name` column, inspect only its migration names (not application/customer rows):

```powershell
npx wrangler d1 execute yr-proservice-db --remote --command "SELECT name FROM d1_migrations ORDER BY name;"
```

Then inspect the expected CMS table columns. The query returns schema metadata only:

```powershell
npx wrangler d1 execute yr-proservice-db --remote --command "SELECT 'cms_pages' AS table_name, cid, name, type, dflt_value, pk FROM pragma_table_info('cms_pages') UNION ALL SELECT 'cms_page_versions', cid, name, type, dflt_value, pk FROM pragma_table_info('cms_page_versions') UNION ALL SELECT 'cms_products', cid, name, type, dflt_value, pk FROM pragma_table_info('cms_products') UNION ALL SELECT 'cms_product_versions', cid, name, type, dflt_value, pk FROM pragma_table_info('cms_product_versions') UNION ALL SELECT 'cms_media', cid, name, type, dflt_value, pk FROM pragma_table_info('cms_media') UNION ALL SELECT 'cms_site_settings', cid, name, type, dflt_value, pk FROM pragma_table_info('cms_site_settings') UNION ALL SELECT 'cms_site_setting_versions', cid, name, type, dflt_value, pk FROM pragma_table_info('cms_site_setting_versions') UNION ALL SELECT 'cms_audit_log', cid, name, type, dflt_value, pk FROM pragma_table_info('cms_audit_log') UNION ALL SELECT 'cms_page_section_recovery', cid, name, type, dflt_value, pk FROM pragma_table_info('cms_page_section_recovery') ORDER BY table_name, cid;"
```

**Interpretation and stop conditions:**
- Save the complete command output with the date, database name and UUID. Do not include customer row data.
- If `d1_migrations` is absent, do not run the second command. Record that the ledger is absent and reconcile against the verified historical evidence.
- If any CMS object, `title`/`route` metadata column, or recovery table is present, do not replay the corresponding SQL file. Partial presence is a reconciliation case, not permission to continue.
- Compare the actual object definitions and columns with all three files in `migrations-production/`. A matching table name alone is not enough.
- Do not write migration-ledger rows during inspection. Do not run `wrangler d1 migrations apply` or any migration SQL as part of this preflight.
- If the output differs from the documented baseline, stop and prepare a schema-specific reconciliation plan before any Production mutation.

These checks do not verify R2 configuration, backups, restore readiness, or API POST behavior.

## Critical metadata limitation
Migration 0003 populates every existing page version with the *current* page title and route. Earlier versions did not store those values, so their historical metadata cannot be reconstructed. This is an accepted data-model limitation, not a faithful historical backfill.

## Execution model
Do not use `wrangler d1 migrations apply` against the repository's shared `migrations/` directory for this CMS release. These files are SQL scripts, not a Wrangler-managed migration directory with an established Production ledger. Execution must be a dedicated, explicitly targeted D1 operation, in order, with a controlled ledger record only after each script's success has been independently verified.

Before execution:
1. Confirm account, database name and exact ID: `yr-proservice-db`, `9bf690db-a74b-43e9-8c38-cc8bab18a9f1`.
2. Confirm live tables and `d1_migrations`; stop if any CMS table or either metadata column already exists, or if migration history differs from the audited baseline. Reconcile rather than replay.
3. Verify the private 2 Dec 2026 SQL export and SHA-256 recorded in the release evidence; retain it outside Git, R2 and public systems. It contains customer PII.
4. Test these scripts on a disposable database seeded with the actual Production schema shape, including representative request rows.
5. Apply foundation SQL first. Verify every expected table/index and verify existing request row counts/content remain unchanged.
6. Apply metadata SQL second. Verify both columns, the route/state index, and zero NULL title/route values for existing page versions.
7. Only then record migration completion in the approved migration ledger. Never insert a ledger row before the corresponding SQL and verification succeed.
8. Run the post-migration read-only endpoint/schema checks before enabling CMS write workflows.

The scripts use `CREATE TABLE/INDEX IF NOT EXISTS` for foundation objects, but are **not generally rerunnable**: metadata uses `ALTER TABLE ADD COLUMN` without conditional column guards. A partial or ambiguous execution must be inspected and reconciled; do not blindly rerun.

## Rollback
There are no safe down-migrations. Do not drop CMS tables as a rollback. If recovery is required, stop CMS writes, preserve forensic state, and restore the verified pre-change D1 backup using a rehearsed procedure. A point-in-time restore can discard writes made after the chosen timestamp; coordinate and verify the recovery point before using it.

## R2 binding and public-delivery verification (separate from D1)
The current `main` version of `wrangler.toml` declares a Production `CMS_MEDIA` R2 binding to `yrproservice-cms-production` and sets `CMS_MEDIA_PUBLIC_BASE` to an HTTPS `r2.dev` host. This corrects the earlier repository-level finding that those declarations were absent. It is configuration in source control, not proof that the deployed Pages environment has the binding, that the bucket is populated, or that an object can be retrieved.

Before enabling CMS R2 uploads or publishing R2-backed media:
- verify the actual Production Pages environment has the `CMS_MEDIA` binding attached to the intended bucket (not Preview and not inventory media);
- verify the configured public host is enabled and can retrieve a known test object; a 404 at the bucket root is not an object-level test;
- verify public access/CORS policy and test a synthetic non-customer image;
- verify D1 metadata, R2 object key/size and public URL agree;
- include the Production bucket in a tested backup/restore procedure.
Do not copy Preview media or customer data as part of this schema release.

## Post-change checks
- Admin pages list and page preview.
- Create/update page draft; revision history and restore.
- Page publish and public lookup by key and route.
- Product/settings list, preview and publish.
- Media list and metadata operations; R2 upload/public retrieval only after R2 readiness.
- Audit rows for each test action.
- Existing request counts, request indexes, public request submission and tracking remain intact.

## Release boundaries
As of the 3 Dec 2026 inspection, the foundation and page-metadata migrations (`0002` and `0003`) are recorded in Production `d1_migrations`; the section-recovery schema from `0004` is present and verified but intentionally not ledgered. Do not replay these migrations or add a ledger row for `0004`. The request-rate-limit repair above is a separate, completed direct DDL operation. Production CMS page content remains unpublished (Home, Services and Team are still drafts), so the public site continues to use its built-in fallback content. The Production CMS R2 binding/public base is configured and one object was verified by HEAD/download integrity checks; this is not a bucket-wide backup. A combined D1+R2 backup and isolated restore rehearsal remains outstanding. Any future schema change still requires its own exact-identity preflight, verified backup, scoped credentials and recovery gates; do not bypass a failed preflight or incomplete recovery plan.
