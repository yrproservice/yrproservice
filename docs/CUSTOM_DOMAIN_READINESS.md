# Custom Domain Readiness

Status: domain purchased — `yrproservice.org` is the selected Production domain. Preferred canonical hostname: `https://yrproservice.org`. Redirect `https://www.yrproservice.org` to the apex hostname. Repository preparation only; no Cloudflare account settings have been changed.

## Goal

Allow YR Proservice Production to use a future business-owned domain without changing the existing Pages, CMS, API, D1, or R2 architecture. Keep Preview on its existing Pages hostname.

## Current application findings

Reviewed on `cms-development`:

- `index.html` contains a relative favicon path and the Vite application entry point. It does not currently declare a canonical URL or Open Graph URL.
- `src/main.jsx` uses same-origin relative API paths (for example, `/api/admin/session` and `/api/cms/public/pages`). These paths naturally follow the hostname and should remain relative.
- `wrangler.toml` has separate Production and Preview environments. It currently has no public canonical-site URL variable.
- `public/robots.txt` permits public crawling. There is no checked-in `public/sitemap.xml` at this checkpoint.
- The application has private Admin/CMS routes and Cloudflare Access-protected APIs. Those protections must be explicitly verified on the eventual custom hostname; a working public homepage does not prove Admin/API protection is correct.

This is a targeted entrypoint/configuration review, not yet a complete repository-wide search for every absolute URL.

## Proposed application preparation

When implementation is approved, use one optional build-time setting such as `VITE_PUBLIC_SITE_URL` for the Production canonical origin.

Requirements:

1. Leave the setting unset for Preview so Preview continues to use its own Pages hostname and never advertises Production as its canonical URL.
2. Normalize the configured value to an origin (HTTPS, no trailing slash); reject invalid values rather than silently generating malformed metadata.
3. Generate canonical URLs from the configured origin plus the current public route. Update them on client-side navigation, including product, service, and published CMS page routes.
4. Do not emit canonical URLs for Admin/CMS workspace routes, request-tracking/private flows, or unknown/not-found routes.
5. Keep all API calls, media paths, and internal navigation same-origin/relative unless a documented external service requires an absolute URL.
6. Add a Production sitemap only after the final hostname is known. Include public, indexable pages only; exclude Admin, CMS previews, customer request flows, and unpublished content.
7. Keep `robots.txt` environment-safe. Do not block the whole Pages hostname while it is still the only Production address, and do not expose private routes in a sitemap.
8. Do not add a permanent redirect from `pages.dev` until the custom hostname, TLS, public pages, forms, media, and Access-protected Admin paths have passed verification.

## Domain choice and DNS preparation

The owner has confirmed `yrproservice.org` as the Production domain and selected the apex hostname (`https://yrproservice.org`) as canonical. `https://www.yrproservice.org` should redirect to `https://yrproservice.org`, preserving paths and query strings. Preview remains on its existing `pages.dev` hostname.

Cloudflare Pages setup notes (account-side work for the owner):

- First associate the chosen hostname with the correct Pages project using **Workers & Pages → Pages project → Custom domains → Set up a custom domain**.
- For an apex domain, Cloudflare requires the domain to be a zone on the same Cloudflare account as the Pages project, with nameservers pointed to Cloudflare.
- A subdomain can use a CNAME to the Pages project hostname, including when DNS remains with another provider. Follow the Pages custom-domain association flow first; a manually added CNAME alone is not sufficient.
- Do not attach the custom hostname to the Preview branch. Production should receive the business domain; Preview should retain its Pages branch hostname.
- Check existing MX, TXT, SPF, DKIM, DMARC, and verification records before any nameserver change. Website DNS changes must not accidentally disrupt business email or domain verification.
- Check CAA records if Cloudflare cannot issue the Pages certificate.

Official Cloudflare references:
- https://developers.cloudflare.com/pages/configuration/custom-domains/
- https://developers.cloudflare.com/pages/how-to/redirect-to-custom-domain/
- https://developers.cloudflare.com/pages/configuration/redirects/

## Cloudflare Access and application verification

Before public cutover, verify the custom hostname against the current Access policy and application routes:

- Public homepage, Products, Services, Team, product/service details, and public contact flows load.
- Product Cart, Dental Chair Request, quotation submission, service requests, and request tracking still call the same-origin APIs successfully.
- `/admin`, `/admin/cms`, `/api/admin/*`, and `/api/cms/admin/*` remain protected by the intended Cloudflare Access policy.
- Unauthenticated requests cannot read or mutate Admin data. Authenticated Admin login, session verification, logout, and CMS media operations work.
- Public CMS reads expose published content only.
- Production D1 and R2 bindings remain unchanged; Preview D1 and R2 remain isolated.
- HTTPS certificate is active, both apex/WWW variants behave as intended, and redirects preserve paths and query strings.
- No mixed-content, CORS, cookie, callback, or hard-coded-hostname issues appear in browser tests.

## Cutover sequence (not performed)

1. Owner has purchased `yrproservice.org` and confirmed the apex hostname as primary; `www` is to redirect to the apex.
2. Complete a repository-wide absolute-URL and origin-dependency audit.
3. Implement and test configurable canonical metadata and a Production-only sitemap.
4. Owner configures the hostname in Cloudflare Pages and DNS. No account-side changes are made by this repository task.
5. Configure the Production build variable for the confirmed canonical origin, without changing Preview.
6. Verify the custom hostname, HTTPS, public customer journeys, media, and Cloudflare Access/Admin routes.
7. Only after successful verification, decide whether to add a redirect from the old Production `pages.dev` hostname. Keep Preview hostnames unchanged.
8. Update business materials and search-engine properties only after the final hostname is live.

## Safety boundary

This document records the owner's domain and hostname decisions; it does not authorize registrar, nameserver/DNS, Cloudflare Access, or Pages custom-domain changes. The owner personally handles those Cloudflare account-side steps. Production deployment, database migration, and PR merge remain separate actions requiring explicit authorization.

No live domain configuration or Production resource was changed while preparing this document.
