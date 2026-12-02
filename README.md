# YR Proservice — Visual Blueprint V8

This version is a structural visual rebuild based on the supplied Visual and Design Blueprint and the latest feedback.

## Design direction

- Montserrat for headings/navigation/UI; Inter for body copy.
- Blueprint palette: YR navy, primary blue, cyan accent, light ice background, dark text.
- Each major page has a different visual purpose instead of repeating the same composition:
  - Home: cinematic / welcoming
  - Products: showroom / commercial
  - Product Details: premium information
  - Services: technical / engineering
  - Team: human / editorial
  - Contact HR: quiet corporate / recruitment
  - Request Centre: one shared visual shell for Product Cart and Dental Chair Requests
  - Quote: focused conversion / enquiry
- Decorative elements are background treatments only; controls are functional.

## Navigation

- Removed Get a Quote from the main navigation.
- Services navigation is a reusable dropdown built from the same 8-service data used by the Services page.
- Home has a dedicated home-mark link.
- Cart remains available because it is part of the product-selection workflow.

## Product improvements

- Product catalogue is presented as a showroom rather than a plain database grid.
- Hero/spotlight areas use product imagery and product-specific links.
- Product actions have a clear purpose:
  - normal product -> Add to Cart
  - dental chair -> Request Chair
  - View Details -> dedicated product detail page
- Product detail tabs are functional: Description, Specifications and Reviews.
- No star ratings or invented review counts are displayed.
- Price and stock are catalogue fields intended for a future admin workspace.
- Dental-chair imagery for the 11 chair models is model-specific and refreshed using current product references. Before final deployment, these external image URLs should be downloaded into /public/catalog/verified/ to make the final site independent of third-party image hosting.

## Services

The approved 8 services remain:

1. Dental Chair Installation
2. Equipment Installation
3. Compressor Installation
4. Dental Suction Installation
5. Underfloor Piping
6. Preventive Maintenance
7. Equipment Relocation
8. Repair and Technical Support

## Contact

Contact is intentionally HR/careers only. Product and technical enquiries use the product/service request flows.

## Request backend

Service, quotation, and dental-chair requests are submitted to the Cloudflare Pages Function at `/api/requests` and saved in the shared D1 `requests` table. The quotation flow stores product/chair selections and location with the request and returns a `YRQ-...` reference; dental-chair requests return `YRC-...`; service requests continue to return `YRS-...`.

The request tracking flow adds `GET /api/track`. It accepts the reference number and the original request email, then returns only the request type, status and submission date for a matching record. No extra migration is required because it reads the `requests` table already created for the earlier phases.

For deployment, configure a Cloudflare Pages D1 binding named `DB` pointing to `yr-proservice-db`, and apply `migrations/0001_create_requests.sql` if it has not already been applied. No new migration is required for quotation, dental-chair, or tracking requests. The API does not send email notifications.

## Production D1 recovery rehearsal — 1 December 2026

The Production D1 export was imported successfully into the dedicated recovery database `yrproservice-production-recovery` (`ee65f3a8-4287-4926-ae4e-3cfbf2fecda3`). The import processed 16 queries, with 67 rows read and 59 rows written.

- Source export: `Production-D1-2026-12-01.sql`
- SHA-256: `98C8DEFD51BF216F2F1EF8CC5B68A780C29DA0BA4D7CB9F25EF16CBBD47F2870`
- Application tables: `requests`, `d1_migrations`
- Request records: 7
- Migration records: 1 — `0001_create_requests.sql`
- Local SQLite integrity check: `ok`
- Remote `PRAGMA integrity_check`: **unverified**; D1 returned `SQLITE_AUTH` (code 7500). Remote table listing, aggregate counts, and migration-history checks passed.

The import was performed only against the dedicated Production recovery D1. Production and Preview databases were not modified.

## Admin dashboard

The private request dashboard is available at `/admin`; it lists and filters requests, shows request details, and updates request status. Its API is protected by Cloudflare Access JWT verification and an administrator email allowlist. Configure the Access application and server-side environment variables described in [PHASE5-ADMIN-DASHBOARD-SETUP.md](./docs/PHASE5-ADMIN-DASHBOARD-SETUP.md) before deployment. The dashboard does not require a new D1 migration.

## Verification note

The production build completes successfully with `npm run build`. Automated tests are not configured yet, so the build verifies compilation but not end-to-end request or admin behavior. The header has no Get a Quote navigation item; quotation is reached through the product/request workflow.

## V8 updates

- Removed the Home text/link from the main navigation; the YR Proservice logo remains the home link.
- Removed the Home item from the mobile navigation as well.
- Refreshed the non-dental-chair product imagery into clean product-focused local images, removing brochure/specification text where the source image allowed.
- Dental-chair imagery and the V7 chair-specific product overrides remain unchanged.

## Image verification pass

The dental-chair catalogue now uses model-specific image URLs verified against manufacturer/product sources rather than the previous local brochure screenshots. The 11 chair models are mapped individually for Cingol X1/X3/X5, Mocom F10/M10/V10, and Morita Signo G20/T100/Z300/G10 II/T500. Old chair `fallbackImg` entries have been removed so a failed remote image cannot silently display the previous brochure screenshot. Before final Cloudflare deployment, these verified images should be downloaded into `/public/catalog/verified/` (or another owned/licensed image directory) and the URLs changed to those local files.
