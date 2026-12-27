# Membership and billing

> **Pre-V2 reference.** V2 uses one metered rate schedule and a shared execution queue. Historical cycles and ledger entries are retained. See the [V2 route inventory](api-reference.md#route-inventory).

Membership uses one plan, `membership`. The configured display name can differ across installations. Disabling sales leaves current memberships active until expiry.

| Capability | Non-member | Active member |
| --- | --- | --- |
| On-site deterministic charting | Available without model billing | Same |
| On-site AI interpretation and follow-up | Available; platform model token prices are multiplied by 1.5 | Available at the configured member prices |
| Free model service | Forbidden | Available when enabled, subject to configured daily turns and concurrency |
| Global execution queue | Standard queue | Priority queue |
| Create an Open API key | Forbidden | Allowed |
| Use an existing valid Open API key | Allowed while not in arrears; AI uses non-member pricing | Allowed while not in arrears; AI uses member pricing |
| WeChat Claw | Forbidden | Available when enabled by the owner; requires an enabled, owned account |

Membership unlocks the separate [daily free service](benefit-model-pool.md) when
enabled, subject to the administrator's existing daily-turn and concurrency settings.
It does not include a token allowance for paid models: subscription fees and paid
model usage are charged separately. Disabling membership sales does not revoke an
existing user's membership. Free allowance is independent of wallet credit;
using it does not consume purchased or bonus coins.

New users who register with a valid [invitation](registration-invites.md) receive
72 hours of this same membership from registration time. The trial grants no wallet
credit and does not charge a subscription fee. Existing expiry checks end the
trial's membership entitlements; invitation eligibility still depends on net paid
recharges. Registering without a code grants no membership. Unused invitation codes
can grant a trial even when membership sales are disabled.

Priority applies when a slot becomes available. An active member does not preempt a running request, and standard requests have no reserved capacity. Paid requests and existing Open API keys require a wallet in good standing. The API can reject a request for arrears even when the displayed spendable balance is zero.
