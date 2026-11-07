# ADR 0006: Roles, members, invitations, branches and company settings

Status: accepted · 7 November 2026 · applies to `apps/api/src/org`

## Rules enforced (each has tests, and each test was shown to fail when the rule is removed)

| Rule | How |
|---|---|
| You can only grant what you hold | Creating or editing a role, inviting someone, or changing a member's role expands any wildcard and requires every resulting permission to be one you hold. Taking permissions away is always allowed |
| You cannot change someone who outranks you | Changing, or deactivating, a member requires you to hold everything their current role holds. An Admin cannot touch an Owner |
| No self-promotion | Follows from the two rules above |
| A company always keeps an active Owner | Demoting or deactivating the last active Owner is refused (`LAST_OWNER`) |
| Safe under concurrency | Every member change locks the Owner rows first, in a fixed order. Without this, two Owners demoting each other at once deadlocked (found by a test) |
| Default roles are locked | They can be copied and the copy edited. A role still used by a member or a pending invitation cannot be deleted |
| Invitation links | `<company id>.<random>`: the company id is not secret and lets the public accept route run under row-level security. Only a hash is stored. They work once, expire after 7 days, are replaced by a new invitation to the same address, and can be cancelled. A link cannot be pointed at another company |
| Invitation accepted by an existing person | Needs their current password. The invitation proves a new person's e-mail, so they are marked verified |
| Everything is audited | Role and member changes and invitations are security events. Changing the negative stock policy is a financial event |

## A consequence worth knowing

By the PRD matrix the default Accountant holds journal approval and export, which the default Admin does not. Under "you can only grant what you hold", an Admin therefore cannot assign the Accountant role. This is deliberate: it stops an Admin gaining journal approval by assigning the role to an accomplice. The Owner can create a "Senior Admin" copy of the Admin role with the extra permissions if the business wants Admins to assign Accountants. **To confirm with the Client** when the PRD matrix is reviewed.

## Layered defences

Concurrent acceptance of one invitation is stopped both by the atomic "claim" update and, independently, by the uniqueness of the e-mail and of the membership. Removing only the first layer leaves behaviour unchanged, so no test can tell them apart; both are kept deliberately.

## Not done yet

Plan user limits on invitations (billing slice), and notification e-mails to members whose role changed (notifications slice).
