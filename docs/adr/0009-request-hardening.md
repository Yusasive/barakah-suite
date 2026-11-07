# ADR 0009: Rate limits, request hardening and uploads

Status: accepted · 7 November 2026 · applies to `apps/api/src/security` and `apps/api/src/files`

## Decisions

| Area | Decision | Why |
|---|---|---|
| Counters | Fixed windows in Redis, counted and expired in one atomic script. Fifty simultaneous requests against a limit of ten let exactly ten through | Exact under concurrency (TRD 5.7) |
| Two stages | Stage one runs before sign-in: the caller's address, plus stricter rules declared on a route (sign-in, sign-up, password reset, invitations). Stage two runs after: per person (300 a minute) and per company (1,500 a minute) | You cannot count people before you know who they are |
| Generous per address, strict per account | An address allows 600 a minute; sign-in is limited to 10 a minute **per e-mail** and 30 per address | Many people share one address in Nigeria (mobile carrier gateways, office networks). The account is what we protect |
| When Redis is down | Requests are let through, and a warning is logged every 30 seconds | An outage of the limiter must not become an outage of the product. The account lockout in the database still protects passwords meanwhile. **To confirm with the Client** whether sign-in should instead fail closed |
| Client address | `X-Forwarded-For` is believed only behind a configured number of proxies (`TRUST_PROXY_HOPS`, 1 behind a load balancer). Otherwise a forged header buys a fresh allowance | Tested both ways |
| Health checks | Never throttled | The load balancer must always get an answer |
| Headers | Strict-Transport-Security (2 years, subdomains, preload), no sniffing, a content policy that forbids everything and forbids framing, no referrer, same-origin opener, same-site resource policy, and `Cache-Control: no-store` on every response including errors | The API serves JSON only; nothing may be cached or framed |
| CORS | Only the app's own origin, with credentials. Everything else gets no CORS headers | A browser on another site cannot read responses |
| Bodies | JSON only: any other type on a request with a body gets 415. Limit 1 MB. Too-large and malformed bodies get proper problem responses with no parser internals | Closes form-based cross-site requests and avoids leaking internals |
| Uploads | The **content** decides: magic bytes must match an allowed type for that kind of upload, and the extension must agree. SVG, scripts, executables and HTML are refused outright. Double extensions, right-to-left overrides and control characters in names are refused. Names are sanitised. Size limits per kind. Spreadsheet versus word document is told apart without unpacking | PRD and TRD 11.5. Malware scanning (ClamAV) is a separate step once a file is in storage (S8) |
| Source hygiene | A test fails the build if any source file contains invisible or direction-changing characters | "Trojan Source" attacks, and it caught one of my own |

## Not done yet

Per-company storage quota and the signed-URL upload flow (with the storage slice), ClamAV scanning (S8), and concurrency limits on heavy exports (with reports).
