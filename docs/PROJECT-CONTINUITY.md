# CURRENT AUTHORITATIVE STATUS — 3 December 2026

**Read this section first.** It supersedes earlier dated scope, branch, PR, Production, and media statements below wherever they conflict. Older entries remain as historical evidence only.

## Repository and deployment

- Repository: `yrproservice/yrproservice`; default branch `main`.
- Current `main` head at this checkpoint: `ee8be8eaa500a0487f1b45128bc62374749014ed`.
- PR #2 was merged on 2 December 2026. PR #4 (Team role-card placeholder fix) was merged on 3 December 2026 as `baac4e00adb26a90cac82d149f2173b866443e04`.
- PR #5 (allow Team page publication with unapproved/absent role photos) was merged on 3 December 2026 as `8f0a12dabd0f3e1deb0d250fb676d7631aa8b7a2`. Dedicated CI [#47065381279](https://github.com/yrproservice/yrproservice/actions/runs/47065381279) passed dependency audit, automated tests (including five new Team publish-validation regression tests), and production build.
- PR #4 dedicated CI passed: `npm ci`, `npm audit --audit-level=high`, `npm test`, and `npm run build`.
- No open pull requests were returned by the latest GitHub query.
- The latest code merge was confirmed live on Production by browser checks of `/team`. The later documentation-only commits on `main` are not themselves evidence of a new Pages deployment.

## Production browser verification

- Public routes `/`, `/products`, `/services`, `/team`, `/service-request`, `/quote`, `/dental-chair-request`, `/track-request`, and `/contact` all rendered with expected headings/forms and no visible error screens.
- `/team`: all four role cards are visible. At 390px mobile emulation, all titles/descriptions were readable, each image area showed a neutral YR-branded placeholder, and no horizontal overflow was observed. No staff photographs were exposed.
- Ordinary product flow: Westcode M-L530 straight handpiece was added to the browser cart, displayed correctly, carried into the quotation page, then removed. Cart was confirmed empty. No quotation was submitted and no server-side customer record was created.
- Dental-chair flow: Signo T100's Request Chair Consultation action opened `/dental-chair-request` and carried the chair into Selected dental chairs. The form was not submitted; no server-side request record was created.
- Product detail checks: Signo T100 and Mocom M10 use the separate chair-request action, not Product Cart. Westcode M-L530 exposes Add to Cart. Dental Chair Installation detail and Product Cart rendered.
- `/track-request` shows an individual reference+email form. Its notice says email-based request history is unavailable; source confirms individual reference tracking POSTs to `/api/track`. Do not describe all tracking as disabled.
- Full narrow-mobile verification was performed for Team only; other routes were checked in the browser's default viewport. No valid tracking lookup, admin login, or Production CMS mutation was performed.


- Additional read-only Production responsive smoke test (3 Dec): /products and /track-request were observed at 375px without horizontal overflow; /services, /service-request, /quote and /dental-chair-request showed no horizontal overflow at the reported desktop widths. The automation could not lock a 390px viewport across routes. One initial homepage pass reported overflow at 1280–1715px, but a follow-up DOM/layout inspection found no overflow and could not identify an offending element. Treat homepage overflow as **inconclusive/unreproduced**, not a confirmed defect or a confirmed mobile pass.

## Production CMS and data state

- Production D1: `yr-proservice-db`, UUID `9bf690db-a74b-43e9-8c38-cc8bab18a9f1`, APAC.
- Migration ledger contains `0001_create_requests.sql`, `0002_production_cms_foundation.sql`, and `0003_production_page_metadata.sql`.
- `cms_page_section_recovery` and its index match `0004_production_page_section_recovery.sql`; this schema is intentionally present without a ledger entry. **Never insert a ledger row or replay 0004.**
- Request submission/tracking rate-limit tables and indexes were separately repaired by direct DDL and verified.
- User-supplied local full export `production-d1-full-backup-2026-12-03.sql` (278,447 bytes; SHA-256 `2e03ce6ba67e9f50366ce8ec8ff6c8cba3a84e9947201da82122b30495c7ec73`) imports successfully into an in-memory SQLite database. Integrity check: `ok`; foreign-key violations: 0; 13 tables; 392 rows; 18 indexes. Counts include 8 `requests`, 111 products and 111 product versions, 4 pages and 4 page versions, 9 site settings and 9 setting versions, 130 audit rows, 1 media row, and 1 page-section recovery row. Migration ledger is exactly 0001–0003; do not add or replay 0004.
- The existing `production-d1-restore-test.sqlite` (40,960 bytes) is an older/incomplete two-table snapshot: only `requests` (7 rows) and `d1_migrations` (1 row). Its integrity check is `ok`, but it is not a full restore and is not equivalent to the 3 December export. The 3 December export is internally consistent, but its source/provenance and point-in-time completeness against live Production remain unverified; no isolated restore rehearsal has been completed.
- Home, Services, and Team CMS page records remain V1 drafts with no published pointer. Site navigation/footer CMS settings are not published. Public routes therefore continue using built-in fallback templates; public smoke tests do not mean CMS drafts were published.
- Testing page is placeholder content and must not be published.
- Production R2 bucket `yrproservice-cms-production` is bound as `CMS_MEDIA` and configured with `CMS_MEDIA_PUBLIC_BASE`. One active JPEG object (66,991 bytes) passed HEAD (200), downloaded-size, and JPEG-signature checks. This is a one-object verification, not a full bucket audit or backup.
- Prices and stock status remain user-managed. Product image acquisition/replacement remains excluded.

## Remaining release blockers — do not mark complete

1. **Production CMS content publication:** Home and Services drafts still need deliberate publication through authenticated CMS actions. PR #5 removes the Team photo-approval publishing blocker: unapproved/absent photos render as placeholders, while any photo marked approved must pass URL and exact-approval matching. The Team draft can now be published without staff photos but has not been published. Live Production `/api/cms/public/pages?key=team` still returns 404 `Published page not found`; `/team` safely renders fallback content with all four role cards.  The Team publish validator now permits unapproved/absent photos to render as neutral placeholders while strictly validating any photo marked approved; the existing Team draft can now be published without staff photos, but it has not yet been published. Do not publish Testing or unverified staff photos. Public fallback pages are live.
2. **Disaster recovery:** a user-supplied 3 December full D1 SQL export now passes SQLite import, integrity, foreign-key and row-count checks, but its source/provenance and live Production completeness are unverified; the existing SQLite restore-test file is only a two-table, seven-request snapshot, not a full restore. A full Production R2 object copy/manifest and isolated combined D1+R2 restore rehearsal remain outstanding. Recovery bucket `yrproservice-cms-recovery` was last observed empty.
3. **Tracking feature scope:** individual reference+email tracking is implemented in source; email-based request history is unavailable until its mailer/session integration is configured and tested.
4. **Valid customer POST acceptance:** do not create a fake customer request. A real customer submission or controlled isolated test environment is required for end-to-end POST acceptance.
5. **Governance and broad QA:** branch protection/rulesets remain absent; full independent security/accessibility/performance audit is not complete. Mobile verification beyond Team is not complete.
6. **Backup credential constraints:** reviewed Wrangler-native D1 export requires D1 Write permission; no approved least-privilege automated Production export credential has been configured. The locally supplied 3 December SQL export does not establish how it was obtained. Do not use a broad account-wide token as a shortcut.

## Tool-use and safety constraints

- The user permits TinyFish only for testing the live Production website. Do not use it for Cloudflare sign-in, dashboard administration, account setup, configuration, deployment, or CMS publishing.
- Never invent completed work; mark unverified facts as unknown.
- Do not submit customer forms or valid tracking lookups as test data.
- Keep `yrproservice-inventory-media` out of CMS work.
- User has authorized independent judgment for Production operations, but use verified preflights and never replay an already-present migration or restore directly into live Production as a rehearsal.

---

# CURRENT SCOPE OVERRIDE — 26 November 2026

**This section supersedes older scope statements below that say product-image sourcing/acquisition is user-owned or disabled.** The user's current instruction explicitly authorizes weekly catalogue image-source monitoring/auditing and retrieval of exact manufacturer binaries, subject to the safeguards below.

- Continue the weekly YR Proservice website/Full Visual CMS progress review and manufacturer-source image audit.
- Image priority: Fussen F200; Cattani AC400Q/AC600Q; MELAG Vacuclave 118; then the six legacy Mocom Silent Power variants and Morita Veraview iX/X800; then remaining cropped, low-resolution, or wrong-model catalogue images.
- Search manufacturer sources first, then official catalogues/manuals, then reliable regional distributors. Verify exact model/variant, regional applicability, source, dimensions, full-product visibility, and aspect ratio.
- A product reference may only be changed after the exact binary is retrieved, saved in the repository, and visually inspected. No generated substitutes, hotlinks, approximate models, or old-image fallback.
- Keep all work on `cms-development` and Preview. No merge, Production publish/deploy, Production D1/R2 binding/data changes, or Production configuration changes without separate explicit approval.
- At review start, branch head was `69eba2ecabc21a1925d966dd95d5579bd29569d6`, main was `0c86d03d3c479a511c48f33f1b9eedbfbd050cd6`; branch comparison was 1,480 ahead / 0 behind, 182 changed files. PR #2 remains open and Draft.
- Exact-head Preview workflow [#45588343400](https://github.com/yrproservice/yrproservice/actions/runs/45588343400) passed all 24 steps: 188 tests (185 passed, 0 failed, 3 skipped), Vite and Pages Functions builds, Preview D1 schema, security/Access checks, exact-head Preview asset verification, 20 public-route screenshots, and customer-flow audit 4/4. Separate isolated-branch Preview D1 persistence workflow [#45569677497](https://github.com/yrproservice/yrproservice/actions/runs/45569677497) passed 4/4 real browser submissions and cleaned all synthetic records; it was not run on the current branch head.
- The 25 November user-confirmed AC100 V6 draft preview and Media Library upload/archive/restore acceptance remain user-reported Preview evidence; AC100 V6 remains unpublished and V4 remains published. Do not alter that state.
- The current source includes beforeunload and tab-switch unsaved-change guards, but current-head browser verification of refresh/tab-close prompts remains outstanding. The Preview Services audit found no published CMS Services page; the public route still uses the static fallback.
- The 26 November image audit found the existing Cattani binaries are Australasia-source files, not verified Region 1 files. The Malaysia-applicable Region 1 catalogue lists AC400Q code 013449 on printed page 20 (not page 19; page 19 is AC400-1P code 013404) and AC600Q code 013549 on printed page 23. Neither Region 1 binary has been extracted. Existing Fussen/MELAG/Mocom/Morita image findings are recorded in `docs/CMS_RELEASE_READINESS.md` and `docs/CATTANI-IMAGE-SOURCES.md`.
- The V10 ZIP was not found in the connected Library during this review; no direct V10 visual comparison was possible. Production R2/public media binding remains absent. Do not configure it without approval.
- Next bounded step: retrieve and inspect the official Fussen F200 image binary, then continue with the Malaysia-specific Cattani Region 1 binaries. If a source is inaccessible, record the exact URL and blocker rather than guessing or installing a substitute.

---

## Request-persistence integration test remains pending — 25 November 2026

- Starting branch head: 4d683b1f714687237a6c9db298a9ff524c7c5670; repository default branch confirmed as main.
- Inspected the three relevant files on cms-development: the main Preview build workflow, the dedicated manual integration workflow and its test script.
- Both workflow definitions are absent from main; the default branch currently has only .github/workflows/worker-preview.yml. A workflow_dispatch file present only on cms-development is not exposed for manual dispatch in GitHub Actions.
- No workaround was committed. Do not move workflow definitions to main without explicit approval, and do not add synthetic request writes to every Preview push.
- The guarded script has not run. It would submit three synthetic requests (service, quotation, dental chair), verify tracking and actual Preview D1 persistence, then clean up only its unique records. It verifies exact Preview D1 name/UUID and Preview HTTPS hostname before writing. Required GitHub secrets are CLOUDFLARE_D1_API_TOKEN and CLOUDFLARE_ACCOUNT_ID.
- The existing customer-flow browser test intercepts POST requests; it is not evidence of D1 persistence. Keep the real request-persistence integration gate pending.
- No D1/R2 data, customer requests, Production settings, workflow files or PR metadata were changed. PR #2 remains Draft/unmerged; Production remains untouched.
- Next decision needed only when scheduling this test: approve a narrowly scoped default-branch workflow entry point, or run the already guarded script locally with credentials. No action is taken on main by default.

## Exact-head Preview verification and current release boundary — 25 November 2026

- Current branch: `cms-development`; exact head `942f3961dd546c8555d1eadc1614fd21e6136cd6`.
- GitHub Actions run [#45559421022](https://github.com/yrproservice/yrproservice/actions/runs/45559421022) passed all 20 steps, including dependencies/audit, tests, both builds, Preview D1 schema check, Preview deploy/asset check, security/Access audit, desktop/mobile screenshots, customer request journey audit, and artifact uploads.
- Run [#45559284324](https://github.com/yrproservice/yrproservice/actions/runs/45559284324) was cancelled during screenshot capture and is superseded by the successful current-head run.
- PR #2 remains Open, Draft, unmerged, targeting `main`. Current PR metadata: mergeable=true, 175 changed files, 1,448 commits; no submitted reviews or review threads. `main` and `cms-development` are not branch-protected. These facts do not authorize merging; the complete diff/history and release gates remain outstanding.
- The D1/R2 recovery plan is updated with Cloudflare's documented D1 Time Travel and R2 durability/bucket-lock capabilities. Actual YR Proservice D1 storage versions and plan, Time Travel bookmark retrieval, R2 bucket-lock configuration, independent backups, and isolated restore drill are still unverified. No Cloudflare account access/action was available in the connected tools; no Cloudflare settings or data were changed.
- Production remains untouched. No Production export, restore, migration, R2 copy, binding change, or deployment was performed. Product-image acquisition/processing/assignment/replacement/publication remains user-owned.
- Next: authenticated read-only Preview CMS verification; safe isolated CMS draft/revision/media/recovery runtime tests; read-only Cloudflare D1/R2 configuration evidence; then full PR diff/history and remaining release gates. Keep PR #2 Draft and do not change Production.

## Exact-head Preview browser verification and durable user instructions — 24 November 2026, 08:30 UTC

- Starting branch head: `443921cdfc2fdc09abfd6da7a8c638a62166fb11`. Branch remains `cms-development`.
- Workflow fix already committed at that head: `.github/workflows/cms-build-check.yml` now installs Playwright Chromium with `npx playwright install chromium`, without the previously failing apt/system dependency installation option `--with-deps`.
- Exact-head GitHub Actions run [#45355842812](https://github.com/yrproservice/yrproservice/actions/runs/45355842812) completed with overall conclusion **success**. Job “Install, test and build website” completed successfully. The run includes dependency installation/audit, automated tests, Vite and Pages Functions builds, Preview D1 schema readiness, Preview deployment/asset verification, security headers/Access boundary audit, Playwright install, desktop/mobile screenshot capture, and customer journey browser audit.
- Downloaded and inspected customer-flow artifact `preview-customer-flow-audit-443921cdfc2fdc09abfd6da7a8c638a62166fb11`: **4 passed, 0 failed**. Passed journeys: Product Cart → quotation; dental chair request remains separate from Product Cart (chair quantity 2 and product cart count 0 in the test); service request validation/submission; HR contact remains HR-only with no generic form and a mailto action. The audit explicitly intercepted `POST /api/requests`; **no request was written to Preview D1**.
- Downloaded screenshot artifact `cms-preview-screenshots-443921cdfc2fdc09abfd6da7a8c638a62166fb11`. It contains 10 desktop and 9 mobile PNG captures across Home, Products, Services, Team, HR Contact, Product Cart, Dental Chair Request, Service Request, Quotation, and Signo T100 product detail (the mobile set has no separate quotation capture). Desktop Home, Product Cart and Dental Chair Request screenshots were visually opened for a spot check. The captured Product Cart and Dental Chair Request pages show their empty states; the browser journey audit independently exercised the populated submission journeys. This is a spot check, not a full V10 pixel-diff/design sign-off.
- Two informational audit artifacts also exist: `preview-product-image-audit-443921cdfc2fdc09abfd6da7a8c638a62166fb11` and `preview-static-image-url-audit-443921cdfc2fdc09abfd6da7a8c638a62166fb11`. These were informational only; **no product image acquisition, processing, assignment, replacement or publication was performed**.
- User's explicit current scope decision: **abandon product image acquisition; leave all product image sourcing/selection/assignment to the user so launch work can proceed without that dependency.** Do not resume image sourcing or assignment unless the user changes this instruction. Do not interpret informational image audits as authorization to alter images.
- Latest branch head was confirmed equal to the tested SHA at inspection. PR #2 was confirmed **Open, Draft, and unmerged**. Production configuration, data and deployment were not changed.
- Important limitation: the screenshot artifact is a short-retention GitHub Actions artifact; this Git checkpoint preserves its artifact name and run link, not the binary screenshots. The customer-flow JSON findings are summarized here so the decision/evidence is not lost when artifacts expire.
- Next safe task: continue the non-image Preview/CMS release-readiness audit. Prioritize authenticated CMS editor workflows and Preview D1/R2 backup/restore/recovery verification. Keep tests isolated from real customer requests; confirm resource identity before any operation. Do not touch Production or merge PR #2 without fresh explicit approval.

## Verified automated core checks — 24 November 2026, 08:12 UTC

- GitHub Actions push workflow run: `45353899185` — [CMS Preview Build Check](https://github.com/yrproservice/yrproservice/actions/runs/45353899185).
- Exact tested commit: `cd79fa21d946f4139ae65bd24a8f2450b5920287`.
- At inspection, these steps were completed with `success`: locked `npm ci`; `npm audit --audit-level=high`; `npm test`; Vite `npm run build`; Cloudflare Pages Functions build; Preview D1 schema readiness query; Preview branch deployment/asset verification; Preview security headers and Access boundaries audit.
- The informational Preview product image fields audit and static image URL audit also completed; these are non-blocking and do not create image acquisition or assignment tasks. Product images remain user-owned.
- Playwright installation was still `in_progress` at the latest step inspection. Desktop/mobile screenshots, customer request journey audit and artifact uploads were pending. Overall run status was still `in_progress`; do not call the workflow fully passed until the final run conclusion is `success`.
- This is the first confirmed exact-head automated evidence for the Services API/routing tests and product-image gate exclusions.
- No Preview D1/R2 content was changed by the verification steps. Production remains untouched. PR #2 remains Open, Draft and unmerged.

## Post-review deployment and PR status refresh — 24 November 2026, 08:11 UTC

- Documentation commits: `6938754375ba184ad6945d93581fd2384fceddc8` (continuity) and `735f99d793d11a8e2c46b0aa3800e990d826d5de` (release readiness).
- Latest branch head: `735f99d793d11a8e2c46b0aa3800e990d826d5de`.
- Cloudflare Pages bot reports the build for exact head `735f99d` is **in progress** at 08:10:45 UTC; no successful result is yet confirmed for this documentation head.
- PR #2 remains Open, Draft, unmerged. Latest GitHub metadata now reports `mergeable=false`; 132 changed files; 1,376 commits ahead of `main`, 0 behind. This supersedes the prior mergeable=true observation. Do not merge.
- No source code or runtime data was changed after the source review; only the two project continuity/release-readiness documents were updated.
## Admin authentication and CMS media recovery source review — 24 November 2026

- Reviewed `functions/_utils/admin-auth.js`, `tests/admin-auth.test.js`, `functions/api/cms/admin/media.js`, and the Preview security audit script at branch head `0c9543d0bcbaddcbefa944d1d59587f9738014f7`.
- Admin API source validates the Cloudflare Access RS256 JWT signature using the Access certificate set, requires the configured issuer and audience, checks expiry and not-before, enforces the one configured authorized email, and fails closed when Access configuration or certificate retrieval is unavailable. Existing unit-test source covers malformed tokens, wrong algorithm/issuer/audience/expiry/not-before, unknown signing keys, invalid signatures, unauthorized email, missing/broadened admin configuration, valid token and certificate-fetch failure.
- This is source inspection only. The auth test file was not executed in this session, and actual Preview Access challenge / authenticated Admin API tests still require workflow or authenticated browser evidence. No claim is made that the full security audit passed.
- Admin session is still not a server-side single-device lock or revocation registry. Concurrent use of the approved shared account remains possible; do not describe local browser state as a security boundary.
- Media API source validates uploaded image bytes and detected MIME type, rejects SVG/unknown formats, limits uploads to 12 MiB, and records R2 metadata/audit events with ambiguous D1 outcomes handled conservatively.
- Media archive is a soft archive: before archive it checks references in saved page, product and site-setting versions; the D1 update repeats the reference guard to cover a concurrent reference; R2 object is retained for recovery. Restore checks that the R2 object exists before unarchiving. No product image files, image paths, product CMS references, or media objects were changed.
- Media history/reference inspection is source-reviewed, not runtime-tested against Preview. Media API regression coverage for archive/restore/reference races and R2 object recovery remains to be verified.
- No D1 or R2 records were mutated in this review. Production remains untouched; PR #2 remains Draft and unmerged.

### Current verified repository / deployment checkpoint

- Branch: `cms-development`.
- Exact branch head at start of this review: `0c9543d0bcbaddcbefa944d1d59587f9738014f7`.
- Cloudflare Pages bot confirmed deployment success for exact commit `0c9543d`; branch Preview URL: `https://cms-development.yrproservice.pages.dev`; immutable deployment URL: `https://b82f9a11.yrproservice.pages.dev`.
- PR #2: Open, Draft, unmerged; GitHub reported mergeable at the previous check; 132 changed files, 1,374 commits ahead of `main`, 0 behind. This history delta and full diff review remain release blockers.
- The GitHub connector available in this session does not expose workflow-dispatch or general push-run listing. Its commit workflow lookup is limited to PR-triggered runs. No exact-head npm test/build/Playwright run result could be retrieved; empty PR-run/status results must not be interpreted as a pass.
- Next: obtain exact-head CI evidence through Actions, inspect screenshot/customer-flow artifacts, then authenticated read-only Preview CMS verification and runtime draft/revision/media/backup-recovery tests. Keep image acquisition/assignment user-owned and do not block launch checks on missing product images.

## Launch-readiness verification checkpoint — 24 November 2026, 08:04 UTC

- Exact `cms-development` head at inspection: `aa16d4c48814edd2b87ef0b2a1706fa35cf28546`.
- Cloudflare Pages deployment bot reports **Deploy successful** for exact head `aa16d4c`. Preview URL: `https://cms-development.yrproservice.pages.dev`; deployment URL: `https://b86de21a.yrproservice.pages.dev`.
- This deployment includes the CMS-managed Services detail-route fallback, current four-service API allowlist compatibility, and the product-image non-blocking test/audit changes. It confirms Preview deployment only; it is not a substitute for Node tests, Playwright screenshots, customer journey verification, authenticated CMS tests or Production readiness.
- PR #2 remains Open, Draft, unmerged; GitHub reported `mergeable=true` at this check. The PR currently contains 132 changed files and is 1,372 commits ahead of `main`, 0 behind. The unusually large history delta and full file diff remain a mandatory review gate.
- GitHub combined commit status and the connector's PR-triggered workflow-run lookup returned no check entries for the tested head. The workflow lookup only returns PR-triggered runs; these empty responses do not prove the push-triggered build workflow passed.
- Service request API now accepts the current approved slugs and temporarily retains the eight prior CMS slugs for backward compatibility. The exact saved Preview Services page still requires authenticated inspection before its content is reconciled.
- Team template uses function/role labels, not invented employee names. Its people cards remain hidden unless each image is explicitly approved for publication; the server-side Team publish gate requires each role image to be valid and explicitly approved. Do not invent staff or use unapproved/random photos.
- Product-image acquisition, replacement and completeness remain user-owned. Image completeness checks are skipped/non-blocking; missing product images display a neutral placeholder. No image files or product image references were changed.
- No Preview D1/R2 data was mutated in this stage. Production resources remain untouched; PR #2 was not merged.

### Immediate next steps

1. Obtain the exact-head automated test/build workflow result and inspect the Playwright screenshot/customer-flow artifacts.
2. Use authenticated Preview access to inspect the saved Services CMS page and the five unpublished product records read-only; do not edit/publish until facts and rollback paths are confirmed.
3. Complete CMS draft/preview/publish/history/restore/delete and media mechanics tests, with only non-product test media where necessary.
4. Complete Preview D1/R2 backup/restore and reference-integrity verification, then security/accessibility/performance and full PR diff review.
5. Keep Production untouched and PR #2 Draft/unmerged pending explicit release approval.

## Service request API slug compatibility fix — 24 November 2026

Source review found a launch-blocking mismatch after restoring the approved four Services categories: the public `/api/requests` endpoint's `ALLOWED_SERVICE_SLUGS` contained only the prior eight legacy service slugs. The four current Services options would therefore have been rejected with HTTP 400 despite appearing in the request form.

Fixed in commits:
- `23e9816c1b57416f7762205d38d683110ca598d3` — add the four approved slugs to the server allowlist.
- `6aa920745d570126fe479ad97f90d3144a7765d1` — add API regression coverage for all four current categories.

The previous eight slugs are retained temporarily for compatibility with any existing published Preview CMS Services content until that record can be inspected and safely reconciled. This prevents an existing CMS page from offering a service option the API rejects. No request data was written and no CMS/database record was changed. The new API tests have not yet been executed; await exact-head workflow evidence.

---

## CMS-managed Service detail route compatibility — 24 November 2026

A separate source review found that `/services/:slug` routing only resolved slugs present in the static fallback array. The Services listing is CMS-driven and may contain saved CMS slugs that differ from the current static fallback; clicking such a service could produce a blank/not-found detail page even though the CMS contained its content.

Fixed in commits:
- `f6916d1408667b52197d925edd67898e5ae98cef` — add `getServiceBySlug()` to resolve saved CMS listing items.
- `ac69f4044a084c0b91829b00e4a97d2b13af19c3` — load CMS-managed service detail content, show a loading state, and provide a Back to Services fallback if no matching item exists.
- `d10e8fa4ef4dc36ce3f1e95b2c86836acf786aec` — route non-static service slugs to the CMS-backed detail resolver.
- `0dbdcb23d9df7d464cf78ba47364619f27130567` — regression test for resolving a saved CMS slug not in the static fallback list.

These changes preserve CMS-managed content and existing known static routes; they do not overwrite the saved Services CMS page. The test source has not yet been executed. No product image, image path, CMS image reference, request data or database record was changed.

## Product-image completeness removed from launch test gates — 24 November 2026

- Test change commit: `7758f298bf6b0e2f59a26b782d54c0567702c1a1`.
- In `tests/product-catalog.test.js`, image file-existence, "all product image gaps assigned", and the MELAG image assignment checks are now explicitly skipped with reasons stating that product-image acquisition/completeness is user-owned and not a launch gate.
- Manufacturer/product specification assertions remain active. The existing static image path policy and CMS image URL/security validation tests remain active because they validate safe reference handling, not image sourcing or acquisition.
- No product images, files, paths, references, or CMS image assignments were changed. Existing product records are preserved. The product cards already render a neutral "Product image unavailable" placeholder when an image is blank or fails, so missing product images need not block core browsing.
- This is a test-source change only; it has not yet been executed by an exact-head workflow. Do not claim it passed until verified.
- The previous workflow's two image audit steps remain informational/non-blocking (`continue-on-error: true`).

## Non-blocking product-image audit workflow adjustment — 24 November 2026

- Workflow commit `8e59ecbaacbffb3e9f21ac789ffadefde14ec53f` changes the Preview product-image-field audit and existing static catalogue image URL check to `continue-on-error: true`. The checks may still report their findings for visibility, but failures in product-image status/URL checks no longer stop the rest of the build/browser/customer-flow pipeline.
- This is a workflow-only accommodation of the user's instruction that product-image acquisition and assignment are user-owned and must not delay launch. No image assets, product image paths/references, CMS image assignments or image content were edited.
- The screenshot step already records image load counts without asserting that every image is loaded; that behavior is unchanged.
- The workflow adjustment has been re-fetched and confirmed in the branch. Exact-head GitHub Actions execution is still pending/unverified; do not claim it ran or passed until its exact push-triggered workflow result is available.
- All non-image tests, builds, security checks, browser screenshots and customer-flow checks remain part of launch readiness.

---

## Current launch checkpoint — 24 November 2026, 08:00 UTC

- Current PR #2 / `cms-development` head: `ce33cba9d0dd115a9c429c03243e6bc8fc8706ab`; PR remains Open, Draft, unmerged. GitHub currently reports `mergeable=false`; do not attempt a merge. PR scope is 132 changed files and 1,356 commits ahead of `main`, 0 behind. The complete PR history/diff review remains required.
- Cloudflare Pages reports deployment success for commit `0cf490411dd94843f95737632e4cb57d905ed5da` (the Services code/test plus continuity checkpoint) at 07:57:59 UTC. Preview branch URL: `https://cms-development.yrproservice.pages.dev`; deployment URL: `https://8c02fc8e.yrproservice.pages.dev`.
- The later head `ce33cba...` is a documentation-only update after the deployed code checkpoint. Do not claim that exact documentation head has its own completed deployment until the Cloudflare status is refreshed.
- Exact GitHub Actions workflow evidence for the Services test remains unavailable: the commit-status and PR-triggered run lookups returned no entries, and the earlier run #45350267061 was cancelled before Playwright/screenshots/customer-flow checks. The test source is committed, but the test itself is **not yet verified as executed**.
- Services fallback data now has the original four approved categories and exact original point lists. Existing saved Preview CMS content remains unverified because authenticated CMS/API access is not available through the current GitHub integration; do not overwrite it blindly.
- Product-image work remains user-owned and excluded. No product image or image reference was modified.
- Production remains untouched. No PR merge, Production migration, binding change, or Production deployment occurred.

## Services restoration Preview deployment checkpoint — 24 November 2026

- Static Services catalogue restoration commit: `dc697df7255ab916533e80078dc513c297678ac8`.
- Regression-test addition commit: `6f2676f2e21e0b8afa8402366b9e5426d8dda2cf`.
- Cloudflare Pages deployment bot reports **Deploy successful** for exact commit `6f2676f` at 07:57:17 UTC, with branch Preview URL `https://cms-development.yrproservice.pages.dev` and deployment URL `https://0905d63c.yrproservice.pages.dev`. This confirms the source update reached Preview; it does not prove the new Node test ran or that the currently published CMS Services record was reconciled.
- PR #2 head after documentation-only follow-ups: `511025e8aa7c2e5f7777ab7068c5689d41562882`; Open, Draft, unmerged, 132 changed files, 1,354 commits ahead of `main`, 0 behind. Latest GitHub mergeability response was true; full history/diff review is still required.
- GitHub combined status and PR-triggered workflow lookup returned no check entries for the latest docs head. The connector's workflow lookup is PR-triggered-only; do not interpret empty results as proof that no push workflow ran.
- No test result is available for the new Services regression test. The separate workflow run #45350267061 remains cancelled and predates the Services correction.
- No product-image assets, catalogue files, product image paths/references or CMS image assignments were changed. No CMS database record was edited. Production remains untouched.

Next: obtain an exact-head test result for `6f2676f` or the latest code-equivalent head; then perform an authenticated, read-only inspection of the Preview Services CMS page before reconciling saved content. Preserve the original four categories and existing route compatibility; do not overwrite published content without a verified recovery path.

---

## Services content restoration — 24 November 2026

A source review found that `src/data/services.js` contained an eight-item replacement catalogue (dental chair installation, equipment installation, compressor installation, dental suction installation, underfloor piping, preventive maintenance, equipment relocation, and repair/technical support), contrary to the user's previously approved requirement to preserve the original four Services categories.

Restored the original four-category content in commit `dc697df7255ab916533e80078dc513c297678ac8`:
1. **Installation & Site Planning** — Floor-plan consultation; Chair & unit setup; System calibration.
2. **Emergency Repair** — On-site diagnostics; Repair support; Loaner equipment.
3. **Preventative Maintenance** — Quarterly check-ups; Wear-part replacement; Performance logging.
4. **Compliance & Safety Audits** — X-ray calibration; Water-line testing; Sterilization audits.

The Services page layout, hero/intro/process/CTA sections, and Contact Us → `/quote` routing were retained. The source data descriptions are limited to the approved original service bullets; no additional service claims were invented.

Added regression coverage in commit `6f2676f2e21e0b8afa8402366b9e5426d8dda2cf` to assert the exact four titles and point lists, preserve the page sections/layout, and retain the HR Contact route protection. **The new test has not yet been executed**; the exact-head workflow/deployment must be checked before claiming it passed.

Important runtime caveat: `getServicesCmsContent()` intentionally uses saved CMS `listing.items` when present, and the Services Manager says route slugs are fixed to preserve existing detail URLs. Therefore this static-template correction does not prove the currently published Preview CMS record has been restored. Read the authenticated Preview CMS content first and reconcile it safely; do not overwrite saved/published content blindly. The intended original four service entries must be preserved, with route slug compatibility checked.

No product images, catalogue assets, image references, CMS image assignments, database records, or Production resources were changed.

---

## Live Git and Preview deployment checkpoint — 24 November 2026

- Current `cms-development` / PR #2 head at inspection: `35b90b4970e39d9d568251be02acecfd8ddd4079`.
- PR #2 is Open, Draft, unmerged, base `main`; GitHub reported mergeable=true at this inspection. Current comparison is 1,348 commits ahead, 0 behind, 132 changed files, 29,507 additions and 1,761 deletions. The large history/diff remains a mandatory complete review gate; mergeability does not mean release-ready.
- GitHub combined commit status returned no status entries and the connector's workflow-run lookup returned no PR-triggered run records for this SHA. This connector's workflow lookup is limited to PR-triggered runs, so those empty results do not establish that no push-triggered workflow exists.
- Cloudflare Pages deployment bot comment was refreshed at 07:55:30 UTC and reports exact commit `35b90b4` **Deploy successful**. Preview URL: `https://c532858a.yrproservice.pages.dev`; branch URL: `https://cms-development.yrproservice.pages.dev`. This confirms a Pages Preview deployment for the exact SHA, not authenticated CMS workflows or Production readiness.
- Separate GitHub Actions workflow [#45350267061](https://github.com/yrproservice/yrproservice/actions/runs/45350267061), associated with JA20 static correction commit `2f230daf80957f02b2e9282754cc523d0914c9e9`, ended cancelled. Locked install, npm audit, tests, Vite build, Pages Functions build, Preview D1 schema check, Preview deployment/asset verification, security/Access audit, and image-status/URL audit steps completed successfully; Playwright install was cancelled and browser screenshots/customer-flow steps were skipped. Do not claim a full workflow pass.
- Product images remain excluded from assistant work by the new user instruction. The Pages deployment success does not verify product image completeness or require image remediation.
- No Production D1/R2, binding, secret, Access setting or deployment was changed. PR #2 was not merged.

### Launch work still required (non-image scope)

1. Re-run/complete exact-head automated tests, Vite and Pages Functions builds, Preview checks, Playwright screenshots and customer-flow audit on the latest source head. Record exact run results.
2. Complete authenticated Preview CMS workflows: save draft, preview draft, publish to Preview, revision history, restore-as-new-draft, delete draft, media upload/archive/restore/reference protection, and concurrent/stale-edit conflict handling. Product-image acquisition/assignment is excluded; test media mechanics only with safe non-product test files if needed and do not change catalogue images or product references.
3. Verify Admin Access/session behaviour and clarify/document the existing limitation: Access JWT + allowlist is enforced, but no server-side single-device lock/revocation registry is confirmed.
4. Review Services and Team CMS defaults against the approved original content. Do not invent replacement service claims, staff names, biographies or photos; preserve unresolved items and seek verified source rather than fabricate.
5. Complete Preview D1/R2 backup/restore and reference-integrity drills with exact resource identity and recovery proof. Do not perform Production data operations.
6. Complete security, accessibility, responsive layout and performance review; compare to V10 only if the approved V10 source is actually available.
7. Review all 132 changed files and 1,348-commit delta against `main`, check branch protection and CI requirements, and produce a clear release/rollback assessment.
8. Production blockers remain: Production R2 bucket/binding/public base absent or unconfirmed in `wrangler.toml`; Production CMS D1 schema/migrations unverified; backup/PITR/restore proof unconfirmed; Access coverage for actual Production hostname unverified; `main` branch protection previously reported disabled. Production must remain untouched until separately authorized and all release gates pass.

## Priority change — launch readiness; product images owned by user — 24 November 2026

**New explicit user instruction:** Proceed with all work required to get the website ready to launch quickly, except product-image acquisition. The user will handle all product images.

This instruction supersedes earlier task lists that assigned product-image acquisition, sourcing, matching, replacement or assignment to the assistant. From this checkpoint onward:
- Do not search for, acquire, source, generate, create, replace, assign, curate or otherwise perform product-image work. Do not edit product-image files, catalogue assets, CMS image assignments, image paths or product image references.
- Leave all product-image acquisition and assignment to the user. Preserve the existing files and references as-is.
- Do not make missing product images or unassigned CMS image fields a blocker to the launch-readiness work. Record them as user-owned post/parallel-launch content tasks, not as code defects.
- Do not invent or substitute product imagery. Do not alter image assets as part of this scope.
- Continue non-image work that materially affects launch readiness: code fixes, verified product text/specification corrections, customer journeys, CMS/editor runtime behaviour, authentication/authorization, security, accessibility, responsive layout, performance, Preview D1/R2 integrity and recovery, deployment verification, operational documentation and release-gate review. If a workflow automatically reports image status, record it for visibility only; do not remediate image content.
- Product facts still require official manufacturer evidence. If exact product identity/specifications cannot be verified, keep the relevant text/data conservative or explicitly pending rather than inventing facts.
- Maintain the approved V10 design and the existing Preview/Production isolation rules.

### Immediate checkpoint status

- PR #2 remains Open, Draft and unmerged; no merge or Production deployment is authorized by this launch-priority instruction.
- Exact correction workflow [#45350267061](https://github.com/yrproservice/yrproservice/actions/runs/45350267061) did **not** pass: its job ended with conclusion `cancelled`. Steps 1–15 (locked install, npm audit, tests, Vite build, Pages Functions build, Preview D1 readiness, Preview deploy/asset verification, security/Access audit, image-field/static image URL audits and artifact uploads) completed successfully; Playwright installation was cancelled, and screenshot/customer-flow steps were skipped. Do not represent this run as a full pass.
- Re-run the current exact branch head through the relevant non-image test/build/browser checks, with screenshots and customer-flow tests retained where they support launch readiness. Do not add image sourcing/assignment work to the workflow.
- Product-image work is explicitly excluded from the assistant's launch scope and remains with the user.

---

# YR Proservice — Permanent Project Continuity Record

**Purpose:** This file is the repository-resident handover for work that must survive loss of ChatGPT conversation history. Read this file at the start of every new work session, then read the linked source-of-truth documents and verify the live GitHub state before acting. Keep it updated in the same branch whenever instructions, decisions, progress, risks, or next steps materially change.

**Last updated:** 24 November 2026 (launch-readiness priority; product images user-owned)  
**Repository:** `yrproservice/yrproservice`  
**Working branch:** `cms-development`  
**Pull request:** [#2 — Build YR Proservice Visual CMS foundation](https://github.com/yrproservice/yrproservice/pull/2)

---

## 1. Start-here instructions for any future assistant or contributor

1. Read this file first.
2. Read [README.md](../README.md), [CMS_RELEASE_READINESS.md](./CMS_RELEASE_READINESS.md), [CMS-PREVIEW-OPERATIONS.md](./CMS-PREVIEW-OPERATIONS.md), and [PHASE-G-MEDIA-HANDOVER.md](./PHASE-G-MEDIA-HANDOVER.md). Read the newest dated checkpoint in each; older entries are historical, not current status.
3. Check the live `cms-development` branch HEAD, PR #2 state/head/base/draft status, latest Actions runs and exact-commit check results. Do not rely on SHAs or workflow statuses copied from an earlier conversation.
4. Work on `cms-development` only. Make small, scoped, reviewable changes; inspect the actual source before editing; test the exact change; record exact commit SHA and exact workflow run; update this continuity record.
5. Do not say a build, test, deployment, audit, migration, CMS operation or browser check passed unless its result was actually inspected for the exact relevant commit/environment.
6. Never treat this file as permission to perform an operation that is prohibited below. If repository documents conflict, follow the latest explicit user instruction and the more restrictive Production/data-safety boundary; record the resolution here.

**The repository, not the conversation, is the durable project memory.** Every future handover must be committed to Git. Do not leave important decisions, pending work, or verification evidence only in chat.

## 2. Hard safety and workflow rules

- Work on branch `cms-development` and the isolated Cloudflare Preview environment.
- PR #2 must remain **Open, Draft, and unmerged** unless the user explicitly approves merging. Do not mark it ready for review or merge it as a convenience.
- Do not merge to `main`, deploy Production, apply Production migrations, publish Production content, or change Production settings/bindings/secrets/resources without explicit user approval.
- Keep Production and Preview completely separate. Never run Preview migration commands against Production D1.
- Preview D1: `yr-proservice-test-db`, ID `7fca4ad0-3baa-4148-ad28-bfd2ef416c16`.
- Preview R2: `yrproservice-cms-preview`.
- Preview site: https://cms-development.yrproservice.pages.dev
- Production D1: `yr-proservice-db`, ID `9bf690db-a74b-43e9-8c38-cc8bab18a9f1`. Production must remain untouched during this work.
- Do not expose secrets, tokens, customer personal data, or private credentials in commits, logs, chat, or screenshots.
- Before any destructive or database operation: confirm the exact environment/database identity, inspect the SQL/operation, determine affected rows/data, establish a recovery/backup path, and verify the result. Do not repeat successful migrations or destructive operations without a demonstrated need.
- Use small, verifiable batches and regular commits/recovery checkpoints. Keep exact evidence linked to the exact commit.
- Do not use broad CSS override piles or blind cascade changes. Inspect V10 structure, routes, components, data and CSS first; make the smallest justified change and verify desktop/mobile.
- Do not claim work is complete based on configuration alone. A workflow definition is not a successful run; a build is not an authenticated CMS runtime test; a static asset check is not a visual-fidelity sign-off.

## 3. Visual source of truth and design requirements

- The sole approved visual baseline is `YR-Proservice-Visual-Blueprint-V10-Verified-Images.zip` (V10). Do not rebuild from old ZIPs, revert to an earlier design, or use older project archives to recover features.
- V10 defines page identity, layout, sections, proportions, cards, spacing, hierarchy and typography. It is not an instruction to make every section blue.
- Palette: Deep Navy `#0B4A88`; Primary Blue `#1E7ED8`; Cyan `#00C2FF`; Pale Blue `#EAF6FD`; Light Grey `#F5F7FA`; Text `#1F2937`; Muted `#687280`; White `#FFFFFF`.
- Typography: Montserrat headings and Inter body; target sizes H1 48, H2 32, H3 24, H4 20, H5 16, H6 12; body 16, small 14, caption 12.
- Maintain readable contrast: dark text on light surfaces and readable bright text on dark sections. Never use pale text on white/light cards.
- Keep distinct identities and transitions for Home, Products, Services, Product Details and Team.
- Product images must show the entire product, preserve aspect ratio, and use contain-style presentation; no crop, stretch, distortion or overflow. Do not silently fall back to old/external images.
- The catalogue image source is the user-provided `catalog.zip` and its existing manufacturer/category folder structure. Match exact product/model variants; never substitute a visually similar model.
- Do not transform source/catalogue images (resize, crop, convert, optimize, recompress or otherwise process them) unless the user gives a new explicit instruction. Rendered-page screenshots used as evidence are not source-image processing.

## 4. Product, content and customer-flow rules

- Use official manufacturer product pages first, then official catalogues/manuals; distributor documents only if official sources are unavailable. Record the exact source URL and model identity.
- Do not invent or extrapolate specifications, compatibility, reviews, ratings, prices, stock status, employee identities or business facts.
- Exact model matching is mandatory (e.g. Morita Signo T100 is not Signo T500; Westcode JA20 optic/light is not JA20 non-optic).
- Price and stock are business data; leave pending until YR Proservice confirms them. Never create fake reviews or star counts.
- Product Details Description / Specifications / Review areas must reflect verified information; when there are no reviews, say so rather than fabricate them.
- Normal products use Product Cart and quotation/request flow. Dental chairs must not enter the normal cart; they use Dental Chair Request. Preserve quantity controls and navigation between the two flows.
- Keep Services' original service information; do not replace it with an invented generic list. Services CTA labels are `Request a Service` and `Contact Us`; Services `Contact Us` routes to `/quote`, not the HR-only `/contact`.
- Contact page is HR/employment contact only, not a general quote/service/product enquiry page.
- Do not invent employees or use unapproved/random staff photos. Preserve exact Team roles: Technical Support; Installation & Service; Customer Support; Project Coordination.
- Do not add redundant navigation CTAs or decorative nonfunctional header controls. Logo/home control navigates Home.

## 5. Full Visual CMS direction

The chosen CMS experience combines:
- Live visual editing alongside a page preview (select/edit sections in context).
- Structured management panels, especially for products, specifications, images, documents and settings.

Preserve Preview-only draft/save/preview/publish workflows, revision history and restore-as-draft safeguards. Publishing in this project means publishing to isolated Preview unless and until a separately approved Production release occurs. Keep normal customer request workflows separate from Admin APIs. Admin dashboard and CMS Admin are private and Access-protected.

Current server-side Admin identity uses Cloudflare Access JWT validation and an administrator allowlist. Do not claim there is a server-enforced single-device lock or revocation registry; source review found that browser `sessionStorage` is local UI state and shared-account concurrent use remains possible. Clarify intended device/session policy before implementing a lock.

## 6. Current verified checkpoint — 24 November 2026

### Repository and release state

- PR #2 body currently records branch/PR head `68ccbc5d7f9290a4f9bae33fab31f53d8cc2589e`, Open, Draft, base `main`, unmerged. Recheck live HEAD before relying on this snapshot.
- Commit `68ccbc5d7f9290a4f9bae33fab31f53d8cc2589e` records the Preview customer-access migration incident and recovery.
- Static catalogue correction commit `2f230daf80957f02b2e9282754cc523d0914c9e9` was created 24 November 2026 at 07:44 UTC. It changes only `src/data/products.js` and corrects the two static Westcode JA20 variant records described below. Confirm whether this commit is already included in the current branch head before any further edit; do not assume ordering from the commit timestamps alone.
- No Production D1/R2, bindings, secrets, Access configuration or deployment was changed. No PR merge or Production release occurred.
- The latest PR body also records exact-head run [#45347722101](https://github.com/yrproservice/yrproservice/actions/runs/45347722101) as successful for head `68ccbc5d7f9290a4f9bae33fab31f53d8cc2589e`: all 21 steps passed, including 21 workflow stages, desktop/mobile screenshot capture, customer-flow audit and artifact upload. This is evidence for that exact commit only, not automatically for later commits.

### Westcode JA20 media/model investigation

- The two original repository assets are distinct files and both exist at the exact Preview asset commit `68ccbc5d7f9290a4f9bae33fab31f53d8cc2589e`:
  - `westcode ja20.webp`
  - `westcode ja20 non optic.webp`
- Visual verification identified `westcode ja20.webp` as the JA20-WH-AL light/optic configuration and `westcode ja20 non optic.webp` as the non-optic configuration. Do not swap or replace these files based only on a product name.
- The static data correction in commit `2f230daf80957f02b2e9282754cc523d0914c9e9`:
  - Corrects the non-optic record subcategory to `Non-Optic`.
  - Corrects the light record to model code `JA20-WH-AL`, identifies it as the light configuration, and adds the manufacturer-supported cellular-glass optics specification.
  - Retains the two original image paths and changes no image file.
- Manufacturer evidence available in the review: the Westcode light-configuration page identifies `JA20-WH-AL`, cellular-glass optics, 20:1 reduction, 2,000 rpm and 80 N·cm. The current manufacturer model guide identifies the non-optic legacy model as `A3028`, while a Westcode comparison table still labels the non-optic JA20 as `JA20-WH-NO`. The exact current manufacturer identity for the non-optic variant remains unresolved; do not invent a definitive manufacturer model code or overwrite its source/specs without resolving that discrepancy.
- Duplicate CMS records remain a separate task. Five unpublished CMS records were previously identified: `mocom-v10`, `mocom-f10`, `mocom-goldspeed-evo-e4`, `westcode-ap31`, `westcode-ja20` (see the current audit artifact/PR checkpoint for exact scope). They were unarchived and unpublished and had no published image field at the time of the audit. Verify current records from the authenticated Preview CMS/API before editing.
- Do not publish any of the five records until each exact model identity, manufacturer source, and image are verified. Static catalogue corrections do not automatically reconcile CMS draft/published records.

### Current workflow status for JA20 correction

- Exact correction commit: `2f230daf80957f02b2e9282754cc523d0914c9e9`.
- Workflow run [#45350267061](https://github.com/yrproservice/yrproservice/actions/runs/45350267061) was inspected and remained **in progress** at the last check.
- Completed successfully in that run: locked dependency installation; npm audit; automated tests; Vite build; Cloudflare Pages Functions build; Preview D1 schema readiness; Preview deployment/asset verification; Preview security-header/Access-boundary audit; product image-field audit and artifact upload; static catalogue URL checks and artifact upload.
- Playwright installation was in progress. Desktop/mobile screenshots and customer request journey audit/artifact upload were still pending. Do not report this run as passed until its final conclusion is checked.
- Recheck the latest branch HEAD and exact workflow result. If the run completed, record the final conclusion and any artifact references here and in the release-readiness document.

### Earlier 24 November Preview migration incident

- Run [#45347227246](https://github.com/yrproservice/yrproservice/actions/runs/45347227246) targeted Preview D1 `yr-proservice-test-db` / `7fca4ad0-3baa-4148-ad28-bfd2ef416c16`.
- Migration 0006 completed with five queries and zero rows written. Migration 0007 failed with `duplicate column name: email`; the email column already existed. The run did not complete final schema verification. This was a Preview-only failed migration attempt, not evidence of data loss.
- Read-only schema check [#45347240863](https://github.com/yrproservice/yrproservice/actions/runs/45347240863) passed.
- The workflow was subsequently hardened to inspect `pragma_table_info('customer_request_access_sessions')` and skip migration 0007 if the column already exists. Verify current workflow source and schema before any further migration. Do not rerun migration merely to clear the historical failed status.

### Other latest Preview audit facts from PR #2

- Exact-head run #45347722101 reported 10 routes captured at desktop 1440px and mobile 390px (20 screenshots); all route responses were HTTP 200; measured document widths matched viewport widths; all captured images loaded; zero failed/missing-source/pending images.
- Customer journey audit: 4 passed, 0 failed. Product cart → quotation; dental chair request remained separate (chair quantity 2, product cart count 0); service request validation/submission; HR contact remained HR-only. Audit intercepted `POST /api/requests`; no test submissions were written to Preview D1.
- Five checked CMS records were unpublished, unarchived, and had no published image field at the time of the audit.
- Five corresponding static catalogue URLs returned HTTP 200 and valid JPEG/WebP signatures. Two `.jfif` assets were served as `application/octet-stream`; bytes were valid JPEG. Review MIME normalization before declaring media delivery fully normalized.
- These screenshots are viewport/layout evidence, not V10 pixel-diff approval; the V10 ZIP was not available for direct comparison in that checkpoint.

## 7. Known outstanding work and release gates

Prioritize in this order, updating this file after each meaningful verified stage:

1. **Finish the exact JA20 correction workflow:** recheck run #45350267061, capture final outcome, and verify whether its commit is current branch HEAD.
2. **Resolve JA20 non-optic manufacturer identity:** reconcile Westcode's `A3028` model-guide reference against the `JA20-WH-NO` comparison-table label. Keep uncertainty explicit; do not invent.
3. **Inspect the five unpublished Preview CMS product records individually:** verify exact manufacturer model, product data, image identity, source URL, draft state and publication state. Do not publish while any fact is unresolved.
4. **Verify authenticated Preview CMS/editor workflows and concurrency:** save, preview, publish-to-Preview, restore, delete, media upload/archive/restore/reference protection, Admin Access/session behaviour, and concurrent/stale-draft conflicts. Keep test content/data isolated and do not mutate real customer requests.
5. **Verify live Preview D1/R2 recovery and media integrity:** backup/restore drill, object/database consistency, reference safety and audit outcomes. Confirm database identity before every operation.
6. **Review static image delivery MIME types**, particularly valid JPEG `.jfif` assets served as `application/octet-stream`.
7. **Compare current desktop/mobile screenshots against the actual V10 baseline.** Do not claim pixel/design sign-off until the V10 reference is available and actually compared.
8. **Review product content gaps** against official manufacturer documentation. Do not transfer specs between variants (e.g. Silent Power Evo vs older non-Evo models); leave unsupported fields incomplete.
9. **Complete security, accessibility, performance and abuse-control review**, including Access boundary, public request endpoints, rate limiting and Admin isolation.
10. **Review full PR history and diff** before any release decision. Prior branch comparisons show a very large history delta from `main`; recheck current live counts and inspect all changed files/commits. A green workflow or mergeable indicator is not approval.
11. **Production readiness remains separate:** Production R2 binding/public media base, Production D1 schema/migrations, backup/PITR and tested restore, Access coverage for actual Production hostname, branch protection/review requirements, and full release/rollback plan must be verified before requesting approval.
12. Keep PR #2 Draft and unmerged; Production untouched until explicit user approval.

## 8. Evidence and document hierarchy

- [README.md](../README.md): project overview, V10 design, environments, CMS capabilities and local checks.
- [CMS_RELEASE_READINESS.md](./CMS_RELEASE_READINESS.md): authoritative dated release audit, completed fixes, known gaps and release blockers. Add new dated checkpoints at the top; do not silently rewrite historical evidence.
- [CMS-PREVIEW-OPERATIONS.md](./CMS-PREVIEW-OPERATIONS.md): Preview deployment, D1 migration, secrets and operational recovery procedures.
- [PHASE-G-MEDIA-HANDOVER.md](./PHASE-G-MEDIA-HANDOVER.md): detailed media administration/editor handover and source-level changes.
- [PHASE-G-19-NOV-SOURCE-REVIEW.md](./PHASE-G-19-NOV-SOURCE-REVIEW.md): source-review findings and unresolved follow-ups.
- PR #2 description: running summary of the most recent release checkpoint and verification links.
- GitHub Actions run artifacts: screenshot and JSON audit evidence; artifacts may expire, so preserve important findings and stable links in Git documentation. Never rely on a short-retention artifact as the only copy of a decision or instruction.

## 9. Required format for future progress updates

For every substantial work session, add a dated section at the top of this file and, where relevant, the release-readiness document. Include:

- Exact date/time and branch.
- Starting and ending commit SHA.
- Exact files changed and concise reason.
- User instruction/decision being implemented.
- Environment and database/resource identity, if applicable.
- Tests/builds/audits performed, with exact commands or workflow run IDs and final results.
- What was not tested or not verified.
- Any data/content mutation and its recovery/rollback evidence.
- Outstanding risks, blockers and next single action.
- Explicit statement that Production and PR state were not changed when applicable.

Never write “complete”, “verified”, “passed”, “deployed”, “safe”, or “published” without the matching evidence. Distinguish source inspection, static tests, automated tests, browser tests, Preview deployment, authenticated runtime checks and Production readiness.


## Automatic product-image acquisition disabled — 24 November 2026

The user's current instruction is to abandon product-image acquisition and leave all product-image sourcing, selection, processing and assignment to the user so launch work can proceed without that dependency. This includes automated import workflows, not only manual image sourcing.

To enforce this instruction, the following were removed from `cms-development`:
- `.github/workflows/import-cattani-images.yml` — a push-triggered workflow with `contents: write` that downloaded Cattani AC400Q/AC600Q images, assigned them in product records and the media catalogue, committed the assets and pushed them to the branch.
- `scripts/import-cattani-images.mjs` — the download/validation/file-write script used by that workflow.

Deletion commits:
- `4f04dbfaa23d7756961735c29cd75169e2607d3e` — remove the automatic image-import workflow.
- `e7a5b8b69dc7e666180e2fe7138aa7d166b6d9fe` — remove the automatic image-import script.

This removes the automatic acquisition/assignment path. It does **not** delete or alter existing product image assets, product records, image paths, catalogue entries or CMS media. No image asset or product image reference was changed by these deletion commits. Informational image audits remain non-blocking; safe image-reference validation may remain as code quality/security validation, but must not source, acquire, assign, replace or publish images. Do not reintroduce an automatic product-image importer unless the user explicitly changes the instruction.

The documentation commits are being verified by the normal Preview build workflow. Production remains untouched and PR #2 remains Draft/unmerged.


## Verified Preview CI, customer journeys and responsive captures — 24 November 2026, 09:46 UTC

- Exact tested branch head: `850ac121b921cb2a30601d3baf1d19554ea26751` on `cms-development`.
- GitHub Actions run [#45367777302](https://github.com/yrproservice/yrproservice/actions/runs/45367777302) completed with overall conclusion **success**. Every job step passed: locked dependency install, high-severity npm audit, `npm test`, Vite build, Pages Functions build, Preview D1 schema readiness, Preview Pages deployment/asset verification, Preview security headers/Access boundary audit, informational non-blocking product image field and static URL audits, Playwright install, desktop/mobile screenshots, customer-flow audit and artifact uploads.
- Customer-flow artifact `preview-customer-flow-audit-850ac121b921cb2a30601d3baf1d19554ea26751` was downloaded and inspected: **4 passed, 0 failed**. Product Cart → quotation passed (GOLDSPEED Evo D1-L; quantity control; quotation request type); Dental Chair Request remained separate from Product Cart (X1 quantity 2; product cart count 0); service request validation/submission passed for `installation-site-planning`; HR Contact remained HR-only (Careers & HR Enquiries, no generic form, mailto action).
- The customer-flow audit intercepted `POST /api/requests`; no test request was written to Preview D1.
- Screenshot artifact `cms-preview-screenshots-850ac121b921cb2a30601d3baf1d19554ea26751` was downloaded and contains 20 captures: 10 customer-facing routes at desktop 1440px and mobile 390px. Routes: Home, Products, Services, Team, Signo T100 detail, HR Contact, Product Cart, Quotation, Dental Chair Request and Service Request. All images reported loaded in the Playwright capture diagnostics; zero failed, missing-source or pending images for the inspected Products route. Home, Products, Services and Team desktop/mobile captures were visually spot-checked. This is not a pixel-diff against the V10 source ZIP and is not authenticated CMS editor verification.
- Capture diagnostics reported Products document height 20,175 CSS px desktop and 66,248 CSS px mobile (390px viewport); the mobile full-page PNG is 780 x 132,496 physical pixels because deviceScaleFactor is 2. The very long mobile capture needs a targeted layout/capture sanity check before it is treated as a visual sign-off. Do not assume the tall image itself proves a layout defect; the CI browser log and screenshot are available for follow-up inspection.
- Informational image audit artifacts remain informational only. They do not authorize product-image sourcing, download, processing, assignment, replacement or publication. Product image work remains entirely user-owned.
- This is Preview automated/browser evidence only. It does not complete authenticated Visual CMS editor workflow testing, D1/R2 backup/restore verification, full accessibility/performance review, or PR history/diff review.
- No Production deployment or data changes were made. PR #2 remains Open, Draft and unmerged; do not merge or deploy Production without explicit approval.


## Read-only PR and Preview D1 migration automation review — 24 November 2026, 09:50 UTC

- PR #2 was rechecked: Open, Draft, unmerged; head matched the branch at `0291af49d7fb8ea76bfd532828eb57bd745b3004`. GitHub reports 132 changed files, 30,068 additions and 1,841 deletions; PR history reports 1,393 commits ahead of `main`. The unusually large history delta and full 132-file diff remain a mandatory independent review/release blocker. Do not merge.
- The PR file list includes six D1 SQL migrations and five Preview migration/retention workflows. Read-only source review found the migration workflows explicitly target `yr-proservice-test-db` and verify its expected UUID `7fca4ad0-3baa-4148-ad28-bfd2ef416c16` before SQL execution. The Preview recovery retention job also targets that same Preview database identity. No migration, retention cleanup, D1 write or R2 operation was run as part of this source review.
- `wrangler.toml` source review confirms Production D1 is `yr-proservice-db` (ID `9bf690db-a74b-43e9-8c38-cc8bab18a9f1`) and Preview D1 is `yr-proservice-test-db`; the `CMS_MEDIA` R2 binding and public media base are configured under Preview only. This is repository configuration inspection, not a live Cloudflare binding read or proof of deployed runtime bindings.
- The current PR diff still contains two earlier Cattani product image assets (`ac-400-q.png`, `ac-600-q.png`) and the historical `docs/CATTANI-IMAGE-SOURCES.md`. They predate the user's explicit decision to leave product-image acquisition/selection/assignment to the user. They were not modified or deleted in the importer-removal work. No further image acquisition, assignment, replacement or publication is authorized by the current scope; do not expand this historical image work.
- Initial read-only source review of customer email verification confirms same-origin POST checks, HMAC-based email/code/session hashes, short-lived one-time codes, attempt/rate limits, HttpOnly Secure SameSite=Strict customer session cookies, and customer history query constrained to the verified session email. This is source inspection only; live mailer, verification and customer-history runtime workflows have not been tested against Preview. The mailer binding is optional and the endpoint returns 503 until configured.
- No Production deployment, D1 migration, request creation, R2 mutation, PR merge or product-image change was performed in this review.


## Current continuation checkpoint — 25 November 2026

- Current source head: `60796a9d68304321b6f1425843bc0ca1a73de7da` on `cms-development`; exact-head Preview workflow [#45577033702](https://github.com/yrproservice/yrproservice/actions/runs/45577033702) passed all 24 steps.
- Branch sync: `main` is now an ancestor of `cms-development` via merge commit `a53655cfb6c87539574eb492fbac400824ac3823`. PR #2 is Open/Draft/unmerged and mergeable/clean; 177 changed files remain for deliberate review. Do not merge or release Production.
- Restored the original eight Services entries from the repository's V10-era source commit `6aa40bc24e02b6f8dc42e77580459d85df69ad2e`; updated CMS template and API tests. Read-only Preview Services audit reports no published Services CMS page, so the public route uses the corrected eight-entry fallback. No D1 content was changed.
- Added read-only Preview Services audit and a safe footer fallback for contact number `011-1608 0623` when the CMS field is blank.
- Exact-head CI: 180 tests (177 pass, 0 fail, 3 intentionally skipped); both builds, Preview D1 schema, Preview deployment/assets, security/Access, 20 desktop/mobile screenshots and 4/4 customer-flow checks passed. Screenshots show no horizontal overflow or failed/missing/pending images at tested viewports. Customer-flow POSTs are intercepted; use separate run [#45569677497](https://github.com/yrproservice/yrproservice/actions/runs/45569677497) for actual browser-to-Preview-D1 persistence evidence.
- Product-image work remains user-owned and excluded; price/stock remain user-managed. Production was untouched.
- Actual V10 ZIP is not present in the connected Library; V10 visual comparison remains unverified. Remaining release gates include supported-setting live restore, D1/R2 recovery, Production bindings/Access/backup, branch protection, full PR review and V10 visual sign-off.


## GitHub Actions Node 24 compatibility update — 25 November 2026

- Updated all 9 workflows on `cms-development` to current Node 24 action releases: `actions/checkout@v7.0.1`, `actions/setup-node@v7.1.0`, and `actions/upload-artifact@v7.0.2` where used.
- Repository-wide scan of the 9 workflow files confirmed no remaining v4-v6 references for checkout, setup-node or upload-artifact.
- The action release manifests were checked and each selected version declares the Node 24 runtime.
- Exact-head workflow [#45578847576](https://github.com/yrproservice/yrproservice/actions/runs/45578847576) passed for commit `a10301ab1d181c3aa2eebcabc9feb3ebf2f3e187`; all 24 workflow steps succeeded.
- Test suite: 180 tests, 177 passed, 0 failed, 3 intentionally skipped. Vite and Cloudflare Functions builds, Preview D1 schema, Preview deployment/assets, security/Access audit, read-only Services audit, desktop/mobile screenshot capture and customer-flow audit all passed.
- Browser capture: 20 screenshots across 10 routes at 1440px desktop and 390px mobile. All route responses were HTTP 200; measured document widths equaled viewport widths; all captured image requests loaded; no failed, missing-source or pending images.
- Customer-flow audit: 4 passed, 0 failed. These requests are intercepted and are not evidence of D1 persistence; retain separate browser-to-Preview-D1 evidence [#45569677497](https://github.com/yrproservice/yrproservice/actions/runs/45569677497).
- Workflow log no longer contains the prior GitHub Actions Node 20 deprecation warning. Node SQLite experimental warnings remain visible and are not test failures.
- No Production code, D1/R2 data, binding, secret, Access configuration or deployment was changed. PR #2 remains Draft/unmerged.


## PR #2 technical review checkpoint — 25 November 2026

### Current GitHub state
- PR #2 remains open, Draft and unmerged. GitHub currently reports `mergeable=true` / `mergeable_state=clean`.
- `cms-development` is 1,472 commits ahead of `main`, 0 behind; merge base is the current `main` head `0c86d03d3c479a511c48f33f1b9eedbfbd050cd6`.
- PR diff: 179 files, 32,731 additions, 1,768 deletions. This is a large review surface even though GitHub reports no merge conflict.
- Exact-head CI on `d80925c820a6a65b350c19ce8bbe9e2ce989671b` passed: [workflow #45579468776](https://github.com/yrproservice/yrproservice/actions/runs/45579468776).

### Read-only code review observations
- CMS admin handlers inspected for products, pages, history and publishing call `requireAdmin`; the authentication helper verifies Cloudflare Access JWT signature, issuer, audience, expiry and the single configured admin identity.
- CMS publishing uses conditional pointer updates and D1 batch statements; stale draft/published pointer checks and audit-write confirmation are present.
- CMS/recovery/customer-access/request-history/rate-limit migration workflows explicitly target `yr-proservice-test-db` and fail closed unless the database name and expected Preview UUID match. No Production migration target was found in the inspected workflows.
- Customer email-code access is intentionally unavailable until a private `CUSTOMER_REQUEST_MAILER` service binding is configured. The Track Request UI accurately disables this option and tells customers to use reference + email tracking. Do not present email-based “view all requests” as launch-ready until the mailer and required secret are configured and tested.
- Public request and tracking rate-limit records use plain SHA-256 hashes of email/IP values. This avoids storing the raw values but does not provide keyed pseudonymisation for predictable email addresses. Treat this as a privacy-hardening follow-up; do not claim these hashes are irreversible.
- The PR already contains two Cattani image assets and a catalogue media manifest from earlier work. This checkpoint made no product-image changes; further image acquisition/assignment remains excluded and user-owned.
- Both `main` and `cms-development` remain unprotected and no repository rulesets were found in the last settings check. Do not change branch protection/rulesets or merge/rewrite history without a separately approved governance plan.

### Scope and limitations
- This was a source-level review of high-impact authentication, publish, request access, public API and migration paths; it is not a full independent security audit or Production acceptance test.
- No code, D1/R2 data, bindings, secrets, Access configuration or Production deployment was changed in this review.
- PR #2 remains Draft/unmerged. Remaining release gates still include V10 visual sign-off, Preview/Production backup and restore evidence, Production configuration checks, branch protection, live CMS acceptance and review of the remaining UI/media paths.


## CMS media/editor review and Admin mutation-origin hardening — 25 November 2026

- Added central mutation-origin validation to `functions/_utils/admin-auth.js`. Unsafe Admin methods reject a supplied Origin that does not match the request origin; when Origin is absent, a browser Fetch Metadata value of `cross-site` is rejected. Same-origin browser requests pass. Read-only GET/HEAD/OPTIONS and server-to-server automation that omits browser-origin metadata remain compatible.
- Added Admin auth tests for cross-origin rejection, cross-site Fetch Metadata rejection, same-origin acceptance and read-only compatibility.
- Added `tests/cms-media-api-sqlite.test.js` with real SQLite and a fake R2 binding. It covers valid image upload plus D1/audit registration, invalid image rejection before storage, archive blocking when a saved page revision references the image, and reversible archive/restore while retaining the R2 object.
- Source review covered CMS media upload validation (JPEG/PNG/GIF/WebP; SVG rejected; 12 MB cap), metadata audit, reference detection across page/product/setting revisions, archive/restore, read-only paged orphan inspection, publishing media/route validation, visual editor draft save/publish and persistent section recovery.
- Media archive is deliberately non-destructive: the D1 record is marked archived and the R2 object is retained for restoration. The orphan report is read-only and inspects the `cms/` prefix in batches. No R2 object was deleted or changed during this work.
- Team publishing requires explicit approved image metadata; unapproved team photos are not rendered. Product-image acquisition/assignment remains user-owned and was not changed.
- Exact-head Preview CI [#45582266692](https://github.com/yrproservice/yrproservice/actions/runs/45582266692) passed for `773e36eb7430b48cd78e745eb5cc0c55cdb5e3cb`; all 24 workflow steps succeeded.
- Automated tests: 188 total, 185 passed, 0 failed, 3 intentionally skipped. Vite build and Cloudflare Pages Functions build passed; Preview D1 schema readiness, Preview deployment/assets and security/Access audit passed.
- Browser capture: 20 screenshots across 10 routes at desktop 1440px and mobile 390px. All route responses were HTTP 200; measured document widths matched viewport widths; all captured image requests loaded; no failed, missing-source or pending images were reported.
- Customer-flow audit: 4 passed, 0 failed. This audit uses intercepted customer POSTs and is not D1 persistence evidence; retain separate real browser-to-Preview-D1 verification [#45569677497](https://github.com/yrproservice/yrproservice/actions/runs/45569677497).
- This remains a focused source review plus automated verification, not a complete independent security audit. Assistant did not perform authenticated live CMS media upload/restore browser acceptance. User-confirmed Recovery Bin acceptance remains the live manual evidence for section recovery.
- No Production code, D1/R2 data, bindings, secrets, Cloudflare Access configuration or Production deployment was changed. PR #2 remains Draft/unmerged. Branch protection and repository rulesets remain absent and require a separate approved governance plan.
