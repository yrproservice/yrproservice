# Production request rate limiting

Production uses two SQLite-backed Durable Object classes hosted by the separate
`yrproservice-production-rate-limiter` Worker. Pages binds directly to these
classes; there is no intermediate HTTP Service Binding Worker.

The Pages Wrangler configuration uses `RATE_LIMIT_BACKEND = "durable-object"`
for Production and `RATE_LIMIT_BACKEND = "d1"` for Preview. Preview continues
using the D1 attempt tables from migration 0008. Do not apply migration 0008 to
Production for this design.

The Production Pages environment requires these secret bindings:

- `RATE_LIMIT_ID_SECRET`: HMAC key used by Pages to derive email/IP identifiers.
- `RATE_LIMIT_CALL_SECRET`: HMAC key used to authenticate Pages-to-DO requests;
  the same secret must be configured on the class-owning Worker.

Secrets must be provisioned through the approved Cloudflare secret-management
process. Do not put Production secret values in Wrangler files, source control,
or logs. Tests use only non-production dummy values. Missing bindings or secrets
cause request submission/tracking to fail closed. Rotating the identifier key
changes all derived identifiers, so rotation can reset active quota windows.

Deployment order, when separately approved:

1. Deploy `rate-limit-service/wrangler.toml` to provision the Durable Object
   classes and SQLite namespaces.
2. Verify the Worker and Pages Functions together in a non-Production
   environment with separate namespaces and test credentials.
3. Configure the Production Pages bindings and secrets, then deploy Pages.
4. Keep Preview on its existing D1 backend and do not bind it to Production
   Durable Objects.

The limiter applies the current sliding windows: 5 submissions per email and
20 per IP per hour; 10 tracking attempts per email and 30 per IP per 15 minutes.
Each endpoint checks both dimensions and records neither counter when either
quota rejects the request. Both attempts and replay receipts are cleaned after
24 hours; an alarm also performs cleanup while an object is idle.
