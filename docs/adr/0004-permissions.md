# ADR 0004: Permissions, roles and branch scope

Status: accepted · 7 November 2026 · applies to migration `0004_access_control.sql` and `apps/api/src/access`

## Decisions

| Area | Decision | Why |
|---|---|---|
| Catalogue | Defined once in `packages/contracts/src/permissions.ts` as `module:resource:action`. The API, web apps and tests all import it. The `permissions` table is synchronised from it at start-up | What the database lists is what the code enforces (PRD RBAC-001) |
| Default roles | Generated from the PRD Appendix 19.2 matrix by code, and tested cell by cell | The document and the product cannot drift |
| Owner | The Owner holds **every** permission, through one wildcard grant (`*:*:*`) | The PRD matrix gives Owner fewer rights than Foundation Admin on Halal finance (no delete), which looks like an oversight. The Owner must always be able to delegate anything. **Deviation from PRD 19.2, to confirm with the Client** |
| Deny by default | A route must declare `@RequirePermission`, `@Public` or `@AuthenticatedOnly`. A test walks every route and fails the build if any is undeclared or names a permission that does not exist. At run time an undeclared route is refused, not left open | A forgotten decorator cannot silently open a route |
| Freshness | Permissions, membership status and company status are read from the database on every request | Deactivating a person or editing a role takes effect immediately, not when their token expires |
| Evaluation order | Signed in, company chosen, membership active, company active, module in plan, permission held, then branch scope | TRD 7.5 |
| Branch scope | Stored on the membership (`branch_ids`, empty means all) and passed to every request context. Queries add the filter in later slices | PRD RBAC-006 |
| Plan modules | `@RequireModule`, answered by `EntitlementsService`. Until billing (S5) every company has every module | Keeps the hook in place without blocking anyone by accident |

## A vulnerability found and fixed during this slice

While writing the access tests, a person who owned company A, presenting a token that claimed company B, was treated as an owner of B. Cause: the read policies that let a signed-in person list their own memberships also applied inside a company, so the lookup found their company A membership.

Two independent fixes, each tested:

1. Those three policies (`own_memberships`, `member_roles`, `member_tenants`) now apply only while **no** company is selected. Inside a company a query sees that company and nothing else.
2. The access lookup filters on the requested company explicitly.

The regression tests fail if both are removed, and the database-level test checks the policies directly.

## Not done yet

- Roles, users, invitations and branches management endpoints (next sub-slice).
- Branch filters in queries arrive with each module that has branch-aware data.
- Per-request permission lookups are one indexed query. A cache is added only if measurements show a need.
