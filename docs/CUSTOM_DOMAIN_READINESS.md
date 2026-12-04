# Custom Domain Readiness

Status: domain purchased — `yrproservice.org` is the selected Production domain. Preferred canonical hostname: `https://yrproservice.org`. Redirect `https://www.yrproservice.org` to the apex hostname. Repository preparation only; no Cloudflare account settings have been changed.

## Goal

Allow YR Proservice Production to use a future business-owned domain without changing the existing Pages, CMS, API, D1, or R2 architecture. Keep Preview on its existing Pages hostname.

## Current application findings

Reviewed on `cms-development`:

- `index.html` contains a relative favicon path and the Vite application entry point. It does not currently declare a canonical URL or Open Graph URL.
- `src/main.jsx` uses same-origin relative API paths (for example, `/api/admin/session` and `/api/cms/public/pages`). These paths naturally follow the hostname and should remain relative.
- `wrangler.toml` has separate Production and Preview environments. It currently has no public canonical-site URL variable.
- `public/robots.txt` permits public crawling and advertises the canonical sitemap. `functions/sitemap.xml.js` generates the sitemap dynamically from the built-in catalogue plus published CMS pages and products.
- The application has private Admin/CMS routes and Cloudflare Access-protected APIs. Those protections must be explicitly verified on the eventual custom hostname; a working public homepage does not prove Admin/API protection is correct.

This is a targeted entrypoint/configuration review, not yet a complete repository-wide search for every absolute URL.

## Application preparation implemented on this branch

- `src/main.jsx` now manages canonical and indexing metadata during client-side route changes.
- On the exact canonical hostname `yrproservice.org`, it emits canonical and Open Graph URL metadata for the built-in public routes and successfully loaded published CMS routes.
- Admin routes, cart/quotation/request flows, request tracking, unknown routes, and non-canonical hostnames receive `noindex, nofollow`; canonical/Open Graph URL tags are removed from those states.
- API calls, media paths, and internal navigation remain same-origin/relative. No API, D1, R2, CMS content, or Access behavior was changed.
- This is client-rendered metadata, not server-rendered HTML metadata. It requires browser/runtime verification on the custom hostname before relying on it for indexing.
- `functions/sitemap.xml.js` generates a sitemap from built-in product/service records and published CMS page/product versions. It excludes private flows, admin/API routes, archived CMS products, and the internal `/cms-preview-test` acceptance page. The first live Preview inspection found that the test page was initially included; the route filter was corrected in commit `d333c927`, and `robots.txt` now advertises the sitemap in commit `04dcd8a`. Recheck the refreshed deployment before treating the sitemap output as verified.
- The `www` to apex redirect is not implemented in repository files. Configure it through the owner's Cloudflare-side redirect mechanism after both hostnames are attached and HTTPS is active; preserve path and query string.
- A permanent redirect from the old Production `pages.dev` hostname remains deferred until all custom-host verification gates pass.

## Verification status

- Source edits are committed to this PR branch; sitemap implementation and initial Preview deployment are on `fee91ce1dfd3062a555781fbb6ece8a8f59505e3`. Follow-up fixes: `d333c927` excludes the internal CMS test page; `04dcd8a` adds the canonical sitemap declaration to `robots.txt`.
- The `fee91ce` Cloudflare Pages deployment succeeded and its live Preview sitemap returned 125 URLs, but it exposed `/cms-preview-test`; the follow-up fix is awaiting deployment and a fresh live-response check. The separate Workers build for `fee91ce` was still in progress at last check.
- No live custom-domain, TLS, redirect, SEO crawler, Access, forms, or media verification has been performed.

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
3. Implement and test configurable canonical metadata and a Production-only sitemap; verify the live Preview response excludes internal test pages and that `robots.txt` advertises the canonical sitemap.
4. Owner configures the hostname in Cloudflare Pages and DNS. No account-side changes are made by this repository task.
5. Configure the Production build variable for the confirmed canonical origin, without changing Preview.
6. Verify the custom hostname, HTTPS, public customer journeys, media, and Cloudflare Access/Admin routes.
7. Only after successful verification, decide whether to add a redirect from the old Production `pages.dev` hostname. Keep Preview hostnames unchanged.
8. Update business materials and search-engine properties only after the final hostname is live.

## Safety boundary

This document records the owner's domain and hostname decisions; it does not authorize registrar, nameserver/DNS, Cloudflare Access, or Pages custom-domain changes. The owner personally handles those Cloudflare account-side steps. Production deployment, database migration, and PR merge remain separate actions requiring explicit authorization.

No live domain configuration or Production resource was changed while preparing this document.
