# Official model pool

The platform exposes one official model alias and one pair of input/output token
prices. Administrators can supply that alias with multiple provider/model nodes,
including different underlying models. Users cannot configure providers or keys.
Users can also select the independently configured [free service](benefit-model-pool.md).
This document describes the paid pool; free limits and accounting are separate.

## Configuration and admission

Configure the paid alias, token prices and supplier nodes at `/system/models`. The first configuration establishes a primary supplier that can be edited. Add or remove child suppliers independently. Each supplier needs its own protocol, model ID, endpoint and key. The pool selects among eligible suppliers using their weights.

The advertised capacity must work across every enabled supplier. The pool uses the smallest context and output allowances. The user pays the same configured rate when a supplier changes. Successful requests and user cancellations include reported usage from earlier attempts. A request that ends in a system error costs zero coins. Its actual token usage remains available in the conversation log. The pool can switch suppliers before content starts. A failure after a partial response ends that call.

## Routing and failures

A skipped node emits `model_pool_node_skipped` with `claim_denied`; the claim
contract does not distinguish cooldown, revision changes or other admission
conditions. `model_pool_exhausted` lists attempted and skipped node IDs and
distinguishes `no_claimable_nodes` from `all_attempts_failed`. Infrastructure
failures identify the execution phase and safe error codes without database
messages or row values. Public failure messages remain independent of these
operator diagnostics.

Find provider-attempt diagnostics under the request ID in API logs and the conversation trace. Use the captured protocol, model and HTTP status to confirm supplier errors against the supplier’s own account and logs. Public messages describe recognized failure categories with account-safe details.
