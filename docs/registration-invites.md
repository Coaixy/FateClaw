# Registration invitations

> **Pre-V2 reference.** V2 phone registration does not accept invitation benefits. See the [V2 route inventory](api-reference.md#route-inventory).

Public phone registration is open without an invitation. Image CAPTCHA, SMS
verification, password rules and registration rate limits still apply. An optional
valid invitation grants the new user 72 hours of the existing `membership` identity,
starting at successful registration. Omitting or blanking the code creates an
ordinary account without membership. A supplied invalid code fails explicitly;
the user can clear it and continue with ordinary registration.

The trial uses the existing membership entitlements, daily free-model limits and
expiry checks. Paid model usage remains metered; no wallet credit is granted and
no subscription fee is charged. Expiry returns the account to non-member access.
Membership alone does not qualify the user to invite others: the existing recharge
thresholds still apply. Membership sales being disabled does not disable invitation
trials. Existing users and consumed invitations receive no retrospective grant;
previously issued unused codes grant the trial when redeemed after this change.

Existing login and password recovery remain available without an invitation.
Google sign-in stays disabled.
Authorized administrative user provisioning remains a separate privileged path.

## Policy and allowance

The default cumulative allowance is three invitations at CNY 30 in net paid
recharges, five at CNY 100 and ten at CNY 300. Each invitation lasts seven days.
The owner administrator can edit the increasing threshold/total-allowance ladder
and code lifetime. Historical successful recharge orders count; wallet balance,
bonus grants and administrative balance adjustments do not.
Eligibility uses paid orders less recorded completed refunds. The highest current
qualifying tier determines the automatic total, rather than adding another grant
at every crossing. Upgrading from CNY 30 to CNY 100 changes the total from three
to five, adding two slots. Previously used and reserved slots count against that
total. Repeated payment notifications and refund/recharge cycles cannot reset usage.
Spending wallet credit does not change qualification.

Administrator adjustments are stored separately and survive tier changes. Current
capacity is the automatic total plus that adjustment, bounded to 0–1000. Successful
invitations are never undone: the displayed total is at least the historical used
count. If a downgrade leaves more used slots than current capacity, no new slots
are available. Administrators cannot deliberately reduce the displayed total below
used and reserved slots. Saving only a suspension change preserves the existing
adjustment even when the displayed total is held up by historical usage.

Generating an invitation reserves one slot. Codes are random, single-use and
returned only once; only a hash and a display suffix are stored. Expiration and
revocation release the reservation. Successful registration permanently consumes
the slot, even if the invited user is subsequently deleted. Previewing a code or
sending an SMS does not consume it.

Creation accepts a client-generated UUID `request_key`. Repeating the same request
returns the existing invitation with `code: null` and never reserves another slot.
After a lost creation response, the user can revoke that code and issue a new one;
the plaintext code cannot be recovered from storage.

Administrators can issue operational codes without a user allowance, revoke any
unused code, and suspend an inviter. Suspension blocks both generation and
redemption of that user's outstanding codes. A refund that takes net recharge
below a tier reduces current automatic capacity without deleting invited accounts.
If outstanding codes exceed the remaining allowance, the newest excess codes are
revoked; older invitations keep their reservations. Below the first tier all
unused codes are revoked, and manual adjustments do not bypass the recharge gate.
Code generation and redemption recheck the current ladder. Policy edits reconcile
the owner's allowance on its next account operation; completed refunds and payment
qualification reconcile in the same database transaction.

## Recording a completed refund

Completed-refund registration is an administrative accounting operation for
invitation eligibility. It does not send funds or change wallet balances. The
operator must only record a refund already completed through the payment channel.
A unique refund reference makes retries idempotent; a reused reference with
different details fails, as does an amount exceeding the unrefunded paid order.

## HTTP contract

Types are owned by `@fateclaw/contracts/auth`.

| Method | Path | Result |
| --- | --- | --- |
| POST | `/api/auth/invites/preview` | Validate `{ inviteCode }`; return validity and expiry only |
| GET | `/api/auth/invites/me` | Current user's policy, eligibility, allowance and recent invitations |
| POST | `/api/auth/invites` | Generate one code; return `{ invite, code }` once |
| POST | `/api/auth/invites/:id/revoke` | Revoke an owned unused code; return updated summary |
| GET | `/api/admin/registration-invites/policy` | Read policy |
| PUT | `/api/admin/registration-invites/policy` | Save policy with `expected_revision` |
| GET | `/api/admin/registration-invites/users/:userId` | Read a user's invitation summary |
| PATCH | `/api/admin/registration-invites/users/:userId` | Set total allowance and suspension with `expected_revision` |
| GET | `/api/admin/registration-invites` | List recent operational and user codes, optionally by `user_id` |
| POST | `/api/admin/registration-invites` | Issue an operational code; return `{ invite, code }` once |
| POST | `/api/admin/registration-invites/:id/revoke` | Revoke any unused code |
| POST | `/api/admin/registration-invites/refunds` | Record a completed refund |
| GET | `/api/admin/registration-invites/refunds?user_id=…` | List recent recorded refunds |

All administrative invitation routes require the owner scope. Anonymous signup
accepts optional `inviteCode` in both `POST /api/auth/register` and registration-type
`POST /api/auth/send-sms-captcha` requests. Password recovery does not accept or
require an invitation. User invite links open `/login#invite=…` in registration
mode. The browser reads the fragment locally, so the code is absent from static
host requests and access logs. Invitation values must not be echoed into diagnostics.

When billing marks a payment `reconciliation_required` after account deletion, use the admin billing list to reconcile it. The payment has no wallet to credit.
