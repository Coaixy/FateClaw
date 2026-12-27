# V2 runtime defaults

The backend owns execution and maintenance settings. The operator can inspect runtime status at `/status/`. Old `/system/runtime/` bookmarks lead there. Both methods on `/api/admin/system-config/runtime` return 404.

## Defaults and ownership

| Behavior | V2 setting |
| --- | --- |
| Global concurrent agent requests | 10 |
| Concurrent turns per account | 1 |
| Resident agent processes | 4 |
| Idle process lifetime | 10 minutes |
| Automatic session archiving | Off |
| Manual inactivity threshold and orphan grace | 30 days each |
| Interpretation skill files | 50 files, 100,000 characters per file, 500,000 characters in total |

The API reads the [backend policy](../apps/api/src/modules/system/runtime-policy.ts) and the [agent daemon](../apps/agent-runtime/src/daemon.ts) serializes account turns. These values take effect when the corresponding processes restart. Existing database columns and historical settings stay in place for migration review. The scheduler and local runner do not poll these columns. Automatic Pi session maintenance has been removed. The admin API still supports manual cleanup. Capacity checks, request deadlines and the distinction between automatic archiving and manual deletion remain in force.

### Dispatch and deadlines

The API serializes turns per account, waits for a local process, then requests one of the shared execution slots. There is one ordered wait queue. Its historical Redis key ends in `:normal`. The separate low-balance gate still limits outstanding metered requests. The admin [status endpoint](api-reference.md#get-apiadminruntime-status) distinguishes local capacity from shared slots. An empty shared queue can coexist with a local wait for a process.

The [Agent contract](../packages/contracts/src/agent/index.ts) defines an eight-minute inactivity watchdog and a 25-minute absolute execution limit. The [API timing rules](../apps/api/src/shared/timeout-chain.ts) derive a 27-minute abandoned-inbox threshold, a 30-minute request deadline from submission and a 35-minute session lock. Time spent queueing counts toward the API deadline. `AGENT_REQUEST_TIMEOUT`, `AI_CHAT_REQUEST_TIMEOUT`, `AGENT_RUNTIME_REQUEST_TIMEOUT_MS` and `AGENT_RUNTIME_REQUEST_MAX_DURATION_MS` no longer affect these values.

Deploy the API, daemon, contracts and admin together after draining earlier requests and checking old queues. The daemon consumes `ipc:{accountId}:inbox`. The API consumes the AI result queue and the chart, visualization and memory RPC queues. Historical priority inboxes are only inspected by the stale-message sweeper. Legacy external delivery queues are left untouched.

## Operator controls

- `/system/agent/` stores the owner’s instructions as numbered revisions. Request admission captures the current revision with the published skill directory. `/billing/costs/` holds supplier rates, separate from the price charged to users.
- The site owner controls chart availability and pinned interpretation revisions under `/skills/`. Existing source files and subscriptions remain intact. See [Skill storage](deployment-split.md#user-skill-storage).
- `/system/memory/` controls whether the service can use [cross-conversation memory](memory.md). User opt-in still applies. `memory_control` stores `enabled` and the compare-and-swap `revision`. Migration 0112 copies the earlier switch once. Token budgets, extraction limits, model routing and worker behavior use the built-in defaults.
- `/system/models/` controls model creation, connection details, primary node, routing, thinking level and rates. The [local V2 launcher](../scripts/start-local-v2.mjs) seeds editable metadata once and keeps provider keys in memory. Keys entered by the operator use the local database. The [skill importer](../scripts/v2-import-skills.mjs) reads published skill files only when `pnpm v2 import-skills` runs.
- The WeChat worker and binding endpoints are retired. See [historical account data](openclaw-integration.md).

## Upgrade work

The full backend runs pending `runtime_upgrade_tasks` after database and Redis initialization and before starting IPC consumers. Cleanup of the retired LIST concurrency queues commits a database receipt only after Redis deletion succeeds. Failure rolls back the receipt and fails startup so the operation can retry; later starts skip completed work. Supported upgrades must replace the old API and daemon processes together rather than leave old queue writers running alongside the new deployment.
