# Free model service

> **Pre-V2 reference.** V2 admits no new allowance requests. Completed results can still be delivered under their original billing terms. See the [V2 route inventory](api-reference.md#route-inventory).

At `/system/benefit-models`, add an enabled supplier with a model, endpoint and credential, then turn on the pool. It starts disabled. The paid pool is configured separately. Users choose the service from the composer.

Free requests require active membership and use a separate allowance. Daily turns reset at midnight in Asia/Shanghai and do not carry over. New installations start with three turns per member and two free execution slots. An installation’s saved policy can differ from these defaults. Free usage bypasses wallet admission and never switches a request to the paid pool.

A complete answer uses one turn. A failure refunds it. Cancellation uses a turn once answer text has appeared. Repeated failures after a supplier attempt can limit further requests until the daily reset. Membership expiry blocks new free requests. Accepted work retains its admission.

Check [Public service status](service-status.md) for shared capacity. Network reachability and available inference capacity are independent. See [Official model pool diagnostics](official-model-pool.md#routing-and-failures) for provider-attempt logs. The `benefit` key in the [API reference](api-reference.md#model-settings) identifies this service.
