# Production Readiness Checkpoint — 2026-12-03

Repository: `yrproservice/yrproservice`  
Branch: `production-candidate-2026-12-01`  
Branch head before this checkpoint: `234371f4fe7160a144b927be73dbd7d56e17c412`

This is a factual checkpoint of read-only Production D1 verification performed on 3 December 2026. It does not authorize or record a Production mutation.

## Production D1 identity

- Database: `yr-proservice-db`
- UUID: `9bf690db-a74b-43e9-8c38-cc8bab18a9f1`
- Wrangler environment: `production`
- Binding: `DB`

## Verified live schema

The live database contains the CMS tables:

- `cms_pages`
- `cms_page_versions`
- `cms_products`
- `cms_product_versions`
- `cms_media`
- `cms_site_settings`
- `cms_site_setting_versions`
- `cms_audit_log`
- `cms_page_section_recovery`

The expected 12 `idx_cms_*` indexes were present. The table and index definitions for the page-section recovery feature match `migrations-production/0004_production_page_section_recovery.sql`.

The request rate-limit tables and four expected indexes were also present. A previous read-only verification found these objects present; migration `0008_request_rate_limits.sql` was not replayed.

## Migration ledger discrepancy — unresolved

The live `d1_migrations` ledger contains:

1. `0001_create_requests.sql`
2. `0002_production_cms_foundation.sql`
3. `0003_production_page_metadata.sql`

There is no `0004` ledger row, even though the recovery table and index exist and match the production-specific `0004` SQL file.

**Do not infer the original application time or provenance of migration 0004. Do not blindly replay it or insert a ledger row.** Reconcile only after reviewing the backup/recovery evidence and documenting the ledger-reconciliation method. Do not use the generic shared migrations apply command against Production.

## Recovery record and audit verification

The recovery table contains one record:

- Recovery ID: `88af6c07-ac5d-4693-99fb-1bb9110221f9`
- Page key: `testing`
- Status: `restored`
- Original section index: `0`
- Created: `2026-12-03T03:06:17.379Z`
- Resolved: `2026-12-03T03:06:31.871Z`

The referenced page exists (`testing`, route `/testing`). The referenced version exists, is draft version 1, and has ID `5eb40cb3-6d83-47ee-a19e-be8ca2ed4c71`.

Four corresponding audit events were found for the page between 03:05 and 03:08 UTC:

- `remove_section_recovery` at 03:06:17.544Z
- `update_draft` at 03:06:21.481Z
- `update_draft` at 03:06:31.908Z
- `restore_section_recovery` at 03:06:31.908Z

All four had non-empty metadata. This supports that the recovery workflow operated in Production; it does not prove the restored page content is correct.

## Backup assessment

The local file `production-d1-backup-2026-12-02.sql` was inspected structurally without displaying row values.

- Size: 5,127 bytes
- SHA-256: `13550730178C165E0EB2F1BC22565A9F9D95A87B351906A91D61F176C620FEDD`
- Contains table definitions only for `d1_migrations` and `requests`
- Contains seven `requests` INSERT statements and one migration-ledger INSERT
- Contains no CMS tables, CMS content, recovery rows, or CMS audit history
- Not a full Production D1 backup; do not use as a full restore source

The older `production-requests-backup-2026-11-03.sql` is also requests-only and is not a full backup.

## Local working tree and restore-test status

At checkpoint time, local `git status --short --branch` showed branch `production-candidate-2026-12-01` tracking `origin/production-candidate-2026-12-01`, with these untracked items:

- `migrations-production/`
- `production-d1-backup-2026-12-02.sql`
- `production-d1-restore-test.sqlite`

Leave these items untouched unless explicitly handling them. The production-specific migrations directory contained `0004_production_page_section_recovery.sql` (942 bytes).

The local restore-test SQLite file has **not** been verified. Python and the Windows `py -3` launcher were unavailable. Do not claim restore-test integrity or coverage. A Node.js SQLite package check was proposed but has not yet been run. Do not install Python or modify the SQLite file just to perform this check.

The tracked migration directory contains `migrations/0001` through `migrations/0008`; this is a separate sequence from the production-specific migration directory. Do not assume similarly numbered migrations are interchangeable.

## Remaining gates / next work

1. Inspect available Node.js SQLite packages and, if possible, validate the local restore-test database read-only.
2. Establish a **complete, current, private Production D1 export** that includes CMS and customer-request tables; verify size and SHA-256. Do not expose customer PII in logs or chat.
3. Verify the backup can be restored into a disposable database with the actual Production schema and representative data, then perform integrity and row-count checks.
4. Separately verify Production R2 media backup and restore, object sizes/hashes, binding, public URL, and object delivery.
5. Resolve the missing `0004` ledger row only after the recovery/backup gates and provenance review.
6. Re-run targeted Production endpoint checks. GET requests to `/api/requests` and `/api/track` returned 405 (method restriction); this does not verify valid POST customer journeys. No synthetic customer POST was submitted during these checks.

## Change safety

No Production D1 writes, restores, migration replays, ledger inserts, R2 changes, deployments, or PR merges were performed during this verification. All Production queries described above were read-only.