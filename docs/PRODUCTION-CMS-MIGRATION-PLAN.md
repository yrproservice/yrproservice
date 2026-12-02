# Production CMS migration plan

Status: prepared for isolated review; **not applied to Production**.

## Scope
This directory contains the Production-only CMS schema pair:
1. `0002_production_cms_foundation.sql` — CMS page, product, media, settings and audit tables.
2. `0003_production_page_metadata.sql` — page-version title/route columns, current-metadata backfill and route/state index.

These files are deliberately outside `migrations/`. Do not point Preview workflows or generic Wrangler migration commands at this directory. Do not move these files into the shared migration directory.

The audited Production database was observed with only `0001_create_requests.sql` in `d1_migrations`. Reconfirm live schema and migration history immediately before any execution; this document is not a substitute for that check.

## Excluded migrations
- `0004_request_status_history.sql`: independent request lifecycle feature.
- `0005_page_section_recovery.sql`: Preview-only section recovery feature.
- `0006_customer_request_access.sql` and `0007_customer_request_session_email.sql`: customer email-code/session feature; 0007 depends on 0006.
- `0008_request_rate_limits.sql`: Preview-only storage; audited Production uses Durable Objects.

## Critical metadata limitation
Migration 0003 populates every existing page version with the *current* page title and route. Earlier versions did not store those values, so their historical metadata cannot be reconstructed. This is an accepted data-model limitation, not a faithful historical backfill.

## Execution model
Do not use `wrangler d1 migrations apply` against the repository's shared `migrations/` directory for this release. These files are SQL scripts, not a Wrangler-managed migration directory with an established production ledger. Execution must be a dedicated, explicitly targeted D1 operation, in order, with a controlled ledger record only after each script's success has been independently verified.

Before execution:
1. Confirm account, database name and exact ID: `yr-pro-service-db`, `9bf690db-a74b-43e9-8c38-cc8bab18a9f1`.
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

## R2 prerequisite (separate from D1)
Before enabling CMS R2 uploads or publishing R2-backed media:
- create/use a dedicated Production CMS bucket (not Preview and not inventory media);
- configure the Production `CMS_MEDIA` binding;
- configure `CMS_MEDIA_PUBLIC_BASE` to the intended HTTPS public host;
- verify public access/CORS policy and test a synthetic non-customer image;
- verify D1 metadata, R2 object key/size and public URL agree.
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
This branch is a preparation artifact. No Production SQL, D1 writes, restore, R2 changes, Cloudflare configuration, deployment, or PR merge is performed by committing these files. A Production migration requires its own execution workflow, scoped credentials and preflight gates. The user has authorized independent judgment, but that does not make a failed preflight or incomplete recovery plan safe to bypass.
