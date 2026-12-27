# FateClaw API Reference

> Base URL: `http://localhost:3000` (configurable through the `API_PORT` environment variable)

> Human-readable names, sample content, and error messages below are translated into English for this reference. Actual server messages and default display labels may be Chinese; field names and machine-readable codes are unchanged.

## Route inventory

The API prefixes currently registered in Fastify:

- `/api/auth`
- `/api/account`
- `/api/chat-sessions`
- `/api/messages`
- `/api/model-settings`
- `/api/paipan`
- `/api/memory`
- `/api/service-status`
- `/api/issues`
- `/api/announcements` — public popup notices and poll results; authenticated `PUT /:id/vote` submits complete single-choice or multiple-choice selections; owner management under `/api/admin/announcements` ([contract](announcements.md))
- `/api/billing`
- `/api/admin`
- `/api/health`
- `/api/ready`

## Execution modes

A successful chat submission acknowledges a queued request. Read the persisted messages for results or follow the [WebSocket stream](#ai-chat-websocket-stream). The chart preview and commit endpoints run deterministic calculations. AI Chat can also save charts during a turn. The saved chart remains available if the turn ends before an assistant reply.

## Authentication

Business endpoints require a JWT in the request header unless explicitly marked public. Public endpoints include graphical captchas, login/registration/password recovery, share previews, chart catalog/preview, status pages, payment notifications, and health checks.

```
Authorization: Bearer <token>
```

---

## Auth endpoints

Google sign-in is disabled. All interface languages use mainland China phone
authentication. The former `GET /api/auth/google/start`,
`GET /api/auth/google/callback`, and `POST /api/auth/oauth/exchange` endpoints are
no longer registered and return 404. The Web OAuth callback page has also been
removed. Existing users, OAuth identity records, and issued sessions are preserved;
accounts that only used Google cannot start a new session through Google.

V2 phone signup and registration SMS requests use ordinary verification. They issue no trial membership. The invitation endpoints have been retired.

The authentication routes also include:

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/auth/captcha` | Get a graphical captcha challenge |
| POST | `/api/auth/me/send-sms-captcha` | Send an SMS verification code for an authenticated user's phone-change or reset flow |
| POST | `/api/auth/change-password` | Change an authenticated user's password |
| POST | `/api/auth/reset-password` | Recover a password without logging in |
| POST | `/api/auth/me/reset-password` | Reset the authenticated user's own password |

### POST /api/auth/register

Register a new user.

**Request Body**

```json
{
  "phoneNumber": "13800138000",
  "password": "test-password123",
  "smsCaptchaCode": "123456"
}
```

| Field | Type | Required | Description |
| -------------- | ------ | ---- | ------------------ |
| phoneNumber | string | Yes | Mainland China phone number |
| password | string | Yes | At least eight characters |
| smsCaptchaCode | string | Yes | SMS verification code |

**Response 201**

```json
{
  "token": "eyJhbGciOi...",
  "user": {
    "id": "550e8400-e29b-41d4-a716-446655440000",
    "phone": "138****8000",
    "phone_masked": "138****8000",
    "phone_verified": true,
    "role": "consumer",
    "purchased_coins": 0,
    "bonus_coins": 0,
    "reserved_coins": 0,
    "created_at": "2026-03-28T10:00:00.000Z"
  }
}
```

**Error 400**

```json
{ "error": "This phone number is already registered" }
```

---

### POST /api/auth/login

Log in and receive a JWT.

**Request Body**

```json
{
  "phone": "13800138000",
  "password": "123456",
  "captcha_token": "captcha-token",
  "captcha_answer": "A7KD2"
}
```

| Field | Type | Required | Description |
| -------------- | ------ | ---- | ------------------ |
| phone | string | Yes | Mainland China phone number |
| password | string | Yes | Login password |
| captcha_token | string | Yes | Graphical captcha token |
| captcha_answer | string | Yes | Graphical captcha answer |

**Response 200**

```json
{
  "token": "eyJhbGciOi...",
  "user": {
    "id": "550e8400-e29b-41d4-a716-446655440000",
    "phone": "138****8000",
    "phone_masked": "138****8000",
    "phone_verified": false,
    "role": "consumer",
    "purchased_coins": 100,
    "bonus_coins": 20,
    "reserved_coins": 0,
    "created_at": "2026-03-01T00:00:00.000Z"
  }
}
```

**Error 401**

```json
{ "error": "Incorrect phone number or password" }
```

---

### GET /api/auth/me

Get the current authenticated user's information. Authentication required.

**Response 200**

```json
{
  "id": "550e8400-e29b-41d4-a716-446655440000",
  "phone": "138****8000",
  "phone_masked": "138****8000",
  "phone_verified": false,
  "role": "consumer",
  "purchased_coins": 100,
  "bonus_coins": 20,
  "reserved_coins": 0,
  "created_at": "2026-03-01T00:00:00.000Z"
}
```

---

### POST /api/auth/send-sms-captcha

Send an SMS verification code. Use `type = 1` for registration and `type = 0` for password recovery.

**Request Body**

```json
{
  "type": 1,
  "phoneNumber": "13800138000",
  "captcha_token": "captcha-token",
  "captcha_answer": "A7KD2"
}
```

| Field | Type | Required | Description |
| -------------- | ------ | ---- | ------------------------------------- |
| type | number | Yes | `1` for registration, `0` for password recovery |
| phoneNumber | string | Yes | Mainland China phone number |
| captcha_token | string | Yes | Graphical captcha token |
| captcha_answer | string | Yes | Graphical captcha answer |

**Response 200**

```json
{ "success": true }
```

**Error 400**

```json
{ "error": "Only one SMS verification code can be sent every three minutes" }
```

---

## Account management

These endpoints require authentication. Historical account records remain available to their owners. WeChat binding, activation and polling are retired.

### GET /api/account

Get all WeChat accounts bound to the current user. Authentication required.

**Response 200**

```json
[
  {
    "id": "bot_123@im.bot",
    "user_id": "wxid_abc@im.wechat",
    "name": "Lao Zhang",
    "base_url": "https://ilinkai.weixin.qq.com",
    "get_updates_buf": "",
    "enabled": 1,
    "created_at": "2026-03-01T00:00:00.000Z",
    "owner_id": "550e8400-e29b-41d4-a716-446655440000"
  }
]
```

> The `bot_token` field is never returned.

---

### GET /api/account/:id

Get one account's details. Authentication required; users can view only their own bound accounts.

**Path Params**

| Parameter | Description |
| ---- | ----------------- |
| id | Account ID (bot_id) |

**Response 200** — A single object with the same structure as above

**Error 404**

```json
{ "error": "Account not found" }
```

---

### Other account endpoints

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/account/me/soul` | Read the current user's custom Soul persona |
| PUT | `/api/account/me/soul` | Update the current user's custom Soul persona with `{ "content": "..." }` |
| GET | `/api/account/:id/soul` | Read the specified account's Soul |
| PUT | `/api/account/:id/soul` | Update the specified account's Soul with `{ "content": "..." }` |
| DELETE | `/api/account/:id` | Unbind and delete an account owned by the current user |

---

## Memory

User routes require JWT authentication and operate on the current account's memory. Direct management remains available when automatic learning or model recall is off. See [Memory architecture](memory.md) and `@fateclaw/contracts/memory` for DTOs and lifecycle semantics.

| Method      | Path                                      | Behavior                                                                                              |
| ----------- | ----------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| GET         | `/api/memory`                             | Cursor-paged items; filters `q`, `subject_id`, source `scope_id`, `kind`, `status`, `limit`           |
| GET / PATCH | `/api/memory/settings`                    | Read/update learning, recall and chat editing switches; PATCH requires `revision`                     |
| POST        | `/api/memory`                             | Add `{content, kind?, subject_id?}`                                                                   |
| PATCH       | `/api/memory/:id`                         | Edit `{content, revision}`                                                                            |
| DELETE      | `/api/memory/:id?revision=...`            | Forget an item family and mask its supporting quotes                                                  |
| GET         | `/api/memory/:id/evidence`                | Original quotes with source availability and attribution                                              |
| POST        | `/api/memory/sources/:id/exclude`         | Exclude the complete source from memory processing and retrieval                                      |
| POST        | `/api/memory/clear`                       | `{reset_context?}`, default false; never changes Soul                                                 |
| GET         | `/api/memory/status`                      | Counts and recent jobs, prioritizing active imports                                                   |
| POST        | `/api/memory/backfill`                    | Explicit history learning with optional `session_ids`, `scope_ids`, `client_id`, `from`, `to` filters |
| POST        | `/api/memory/jobs/:id/pause` or `/resume` | Pause/resume an authorized history import                                                             |
| GET         | `/api/memory/scopes`                      | Actor metadata and active bindable subjects                                                           |
| PATCH       | `/api/memory/scopes/:id/binding`          | `{speaker_subject_id, share_subject_memory, display_name?, revision}`                                 |
| GET         | `/api/memory/sessions`                    | Cursor-paged conversation learning settings                                                           |
| PATCH       | `/api/memory/sessions/:id`                | `{learning_enabled, revision}`; turning it off cancels the conversation's pending extraction          |

`indexed_items` in status responses counts items with searchable text.

The owner can inspect `GET /api/admin/memory`, change `PUT /api/admin/memory/policy` with exactly `{enabled, revision}`, or retry `POST /api/admin/memory/jobs/:id/retry`. The status response contains aggregate counts, saved items grouped by origin in `by_origin`, category and 30-day recall, replacement and removal counts in `quality`, failed jobs and UTC-day model usage. A stale revision returns HTTP 409. Chat submissions may include `interactive_answer: true` for answers to question cards. Automatic extraction and history import skip these answers. A memory marked `excluded_from_recall` stays editable in the user library.

## Message history

### GET /api/messages/:accountId

Get conversation history for an account. Authentication required; users can view only messages from their own accounts.

**Path Params**

| Parameter | Description |
| --------- | ------- |
| accountId | Account ID |

**Query Params**

| Parameter | Type | Default | Description |
| ----- | ------ | ---- | ------------------ |
| limit | number | 50 | Number of messages to return, maximum 200 |
| before | string | - | Timestamp cursor; return messages before this time |

**Response 200**

```json
[
  {
    "id": "msg-1711612800000",
    "account_id": "bot_123@im.bot",
    "sender": "wxid_abc@im.wechat",
    "sender_name": "Xiao Ming",
    "content": "Hello",
    "timestamp": "2026-03-28T10:00:00.000Z",
    "is_from_me": 0,
    "is_bot_message": 0
  }
]
```

**Error 403**

```json
{ "error": "You do not have permission to access this account's messages" }
```

---

## AI Chat sessions

LetFate accepts optional UUIDv4 `submission_id` values for both session creation and message submission. Generate one per user action and reuse it only for retries of that action. A message key is bound to its owner, session and normalized input. Repeating an accepted submission returns its request ID. A conflict or uncertain admission returns 409. Read the session history before taking further action. An optional `expected_pool` of `official` or `benefit` must match the session at admission.

Creation accepts `temporary: true` for a separate conversation that stays in ordinary history without long-term memory, persona tools or history import. Recover a creation response through `GET /api/chat-sessions/created/:id?temporary=true` with the original submission ID and mode. The server resolves it within the signed-in account.

A direct `/api/paipan/commit` with `target: "current_session"` and `sessionId` accepts either a saved `previewId` or a fresh `skill` and `input` pair. The former preserves the exact preview and its receipt. The latter runs a fresh calculation.

All endpoints below except share previews require authentication and allow access only to the current user's own sessions.

| Method | Path | Description |
| ------ | -------------------------------------------------------------------- | -------------------------- |
| GET | `/api/chat-sessions` | List AI Chat sessions |
| GET | `/api/chat-sessions/archived` | List archived sessions |
| POST | `/api/chat-sessions` | Create a session, optionally passing `{ "title": "..." }` |
| PATCH | `/api/chat-sessions/s/:sessionId` | Update the session title |
| DELETE | `/api/chat-sessions/s/:sessionId` | Archive the session and clean up local Pi session files |
| POST | `/api/chat-sessions/s/:sessionId/restore` | Restore an archived session |
| POST | `/api/chat-sessions/s/:sessionId/share` | Create or reuse a private session-sharing link |
| GET | `/api/chat-sessions/shared/:token` | Read a session through a share token without authentication |
| GET    | `/api/chat-sessions/s/:sessionId/messages`                           | List messages with `limit`, `before`, and optional `before_id` |
| GET    | `/api/chat-sessions/s/:sessionId/boards`                             | List selectable board summaries |
| POST | `/api/chat-sessions/s/:sessionId/messages` | Send a message with `content` and optional `selected_board_message_id` |
| POST | `/api/chat-sessions/s/:sessionId/messages/cancel` | Interrupt the current session's in-progress AI Chat output |
| POST | `/api/chat-sessions/s/:sessionId/stream-ticket` | Issue a single-use WebSocket stream ticket |
| GET | `/api/chat-sessions/s/:sessionId/messages/:messageId/query-process` | Get a redacted execution timeline |

### GET /api/chat-sessions/archived

Returns up to 500 archived web conversations owned by the authenticated user, including conversations without a client profile. Results use the same session DTO as the active list, sorted by archive time descending. Open API fallback sessions are excluded. The regular `/api/chat-sessions` list continues to return only active conversations.

The web history page provides separate active and archived views with title search, date filters, and local pagination. Archived date filters use `deleted_at` (the archive time). Archived rows offer restoration instead of opening or sharing; `POST /api/chat-sessions/s/:sessionId/restore` returns the session with `deleted_at: null`. The page removes it from the archive list and immediately adds it to recent chats. Failed archive queries show a retry action; failed restores keep the row available. Restoring an already active owned session returns it unchanged, allowing retries after a lost response.

### GET /api/chat-sessions/s/:sessionId/messages

The message response includes `processing` and `processing_request_id`. The request ID is read from the existing session processing lock and is `null` while idle. Clients can correlate it with stream events and persisted message `metadata.request_id` when recovering a turn after a reload.

`limit` defaults to 50 and is capped at 200. Results are ordered by `timestamp DESC, id DESC`. To page into older messages, send the last result's `timestamp` as `before` and its `id` as `before_id`. This compound cursor includes remaining messages sharing the boundary timestamp without repeating the boundary message. Supplying only `before` preserves the existing strict `timestamp < before` behavior; `before_id` alone has no effect. Clients must merge refreshed recent messages with already loaded history.

### GET /api/chat-sessions/s/:sessionId/boards

Returns selectable official and pasted boards from the authenticated owner's session. The newest valid board comes first, matching the default board used by message submission. Duplicate source message IDs are collapsed. Each summary contains `source_message_id`, `skill`, `title` (the artifact title, falling back to the skill), and optional `created_at`; it excludes board text and artifact data.

```json
{
  "boards": [
    {
      "source_message_id": "paipan-res-example",
      "skill": "bazi-paipan",
      "title": "Bazi chart",
      "created_at": "2026-10-17T08:00:00.000Z"
    }
  ]
}
```

Pass a summary's `source_message_id` as `selected_board_message_id` when sending a message. The send endpoint remains responsible for validating that the selected message belongs to the session and contains a board. Omitting it keeps the existing newest-board default. Missing sessions return 404; sessions owned by another user return 403.

### POST /api/chat-sessions/s/:sessionId/messages

Send one AI Chat turn. The server first saves the user message, resolves the model runtime, builds history and active chart context, then asynchronously dispatches to the agent-runtime for `web:{userId}`.

On the first admitted question, an unnamed conversation or one still using its direct-chart title takes the first 20 Unicode characters of the question, with whitespace collapsed. The title and user message commit together. Chart request summaries do not count as questions; pasted charts use the question rather than the chart text. Follow-up questions and custom titles keep the existing title. A manual title equal to a default placeholder or the stored chart request summary is treated as a default because sessions do not track title provenance. Existing conversations are not backfilled.

Successful send responses include the persisted `session_title` for the web sidebar and history list when it can be read. A failed title refresh omits this optional field without failing the admitted turn or releasing its processing lock; reloading the conversation list reads the stored title.

**Request Body**

Regular message:

```json
{
  "content": "What does this chart suggest about my career?",
  "selected_board_message_id": "paipan-res-...",
  "input_kind": "normal"
}
```

User-pasted chart:

```json
{
  "input_kind": "user_pasted_board",
  "pasted_board": {
    "category": "bazi",
    "content": "Chart text pasted by the user",
    "question": "Please interpret my career prospects"
  }
}
```

**Response 200**

Asynchronous mode usually returns:

```json
{
  "text": "",
  "accepted": true,
  "request_id": "aichat-1770000000000-abcdef",
  "session_title": "What does this chart"
}
```

`accepted: true` means only that the backend accepted the request, not that the final reply exists. The outbox handler writes the final assistant message to the message table. The frontend should connect to WebSocket or poll the message list to refresh results.

### AI Chat WebSocket Stream

WebSocket cannot directly reuse a long-lived JWT. The frontend must first call:

```http
POST /api/chat-sessions/s/:sessionId/stream-ticket
Authorization: Bearer <token>
```

Response:

```json
{
  "ticket": "single-use-ticket",
  "expiresAt": "2026-06-14T10:00:00.000Z"
}
```

Then connect to:

```text
ws://localhost:3000/api/chat-sessions/s/:sessionId/stream?ticket=single-use-ticket
```

The ticket expires after 60 seconds, is single-use, and is bound to the current user and session. Event types include `connected`, `agent_start`, `turn_start`, `thinking_delta`, `assistant_delta`, `tool_start`, `tool_update`, `tool_end`, `progress`, `final`, `error`, and `usage`.

### Session continuation and cancellation

- Only one request can be processing in a session at a time, tracked by Redis key `session:processing:{sessionId}`.
- `POST /api/chat-sessions/s/:sessionId/messages/cancel` releases pending state, concurrency slots, and the local agent lease, and writes a cancellation request to `ipc:{runtimeId}:cancel`.
- If a session has been inactive for a long time and its local Pi session file is missing, the message list returns `continuation_blocked`. The frontend should prevent follow-up messages and ask the user to start a new conversation.

---

## Direct chart calculation

Direct chart endpoints call internal TypeScript runners in the API process and return structured `skillContext`. Preview requests neither write to a session nor require a model `llmRuntime`.

| Method | Path | Description |
| ---- | --------------------- | -------------------------------------------------- |
| GET | `/api/paipan/catalog` | Public endpoint listing system chart types available for direct calculation |
| POST | `/api/paipan/preview` | Public endpoint; pass `skill` and `input` to preview without writing to a session. A valid JWT supplies user context |
| POST | `/api/paipan/commit` | Authentication required; submit previewed or newly calculated results to AI Chat |

`commit.target` supports `new_session_from_preview` and `current_session`. Pass `sessionId` when submitting to the current session. You can also pass `skill` + `input` for the server to calculate and save a chart immediately.

Submitting the same `previewId` again as its owner returns the existing session and messages while they remain available. A guest preview is bound to the first successful submitter. Session creation and both chart messages commit together. Appending a chart to an existing session also writes both messages in one transaction.

The built-in system chart catalog is maintained in `apps/api/src/modules/chat/paipan-registry.ts`. Common `skill` values include:

- `bazi-paipan`: Bazi chart calculation
- `ziwei-paipan`: Ziwei Doushu chart calculation
- `qimen-paipan`: Qimen Dunjia chart calculation
- `iching-paipan`: Liuyao Najia chart calculation
- `jingzhan-paipan`: Zhouyi Jingzhan chart calculation
- `meihua-paipan`: Meihua Yishu chart calculation
- `liuren-paipan`: Da Liu Ren chart calculation

The `skillContextEntry` in a `preview` response contains:

```json
{
  "previewId": "uuid",
  "skillContextEntry": {
    "skill": "bazi-paipan",
    "output": "Formatted chart summary",
    "artifactType": "skill.bazi-paipan",
    "artifactTitle": "Bazi chart",
    "artifactData": {}
  },
  "expiresAt": "2026-06-14T10:30:00.000Z"
}
```

`artifactData` contains structured chart data. After submission, it is saved in message `tool_context`; later AI Chat turns use it as chart context instead of recalculating the chart.

---

## Public service status

`GET /api/service-status` is public and reads saved upstream network observations.
The response identifies the measurement as `probe_kind: "http_head"` and contains `status` (`operational`,
`unavailable` or `unknown`), `checked_at`, `latency_ms`, `check_interval_seconds`
(21600), `stale_after_seconds` (43200), and up to 28 history samples with only
`checked_at`, `status` and `latency_ms`. Node identities, counts, connection details
and provider errors are not returned. Responses permit public caching for 60 seconds.
`token_usage` adds the platform's recorded `total_tokens`, UTC `today_tokens`,
snapshot `updated_at` and seven ascending `daily` points (`date`, `tokens`),
including days with no usage. These are aggregate counts without account details.

The full API startup runs shared network checks every six hours, stopping at
the first upstream HTTP response for each pool. Results older than twelve hours
become unknown. See
[Public service status](service-status.md) for probe budgets and metric boundaries.

## Issues

Public feedback uses `/api/issues`; authenticated users create and edit their own content. Owner administrators manage `/api/admin/issues`. See [Issues](issues.md) for endpoints, anonymous identity boundaries, moderation and rate limits.

## Model Settings

V2 uses one metered service. Authenticated `GET /api/model-settings` returns the public model and its input and output prices. A missing model indicates that the service is unavailable. `PUT /api/model-settings/confirm-metered` accepts exactly `{session_id}` to move one owned, idle legacy conversation to metered billing. Active requests return 409. The old preference endpoint has been removed. New turns use the site configuration without accepting model or skill selections.

## Skills

The owner manages two groups under `/api/admin/skills`. The public chart catalog is `/api/paipan/catalog`. The previous `/api/skills` routes for editing, sharing, installing and subscribing are retired. Existing skills, ownership, revisions and subscriptions remain available for migration. See [Skill storage](deployment-split.md#user-skill-storage).

## Registration invitations

V2 does not register the user or admin invitation endpoints. The [historical invitation contract](registration-invites.md) describes pre-V2 records.

## Wallet and token billing

### GET /api/billing

Get the current user's wallet balance and monthly token billing overview. Authentication required.

**Response 200**

```json
{
  "monthly_tokens_used": 905000,
  "monthly_charged_coins": 12.5,
  "purchased_coins": 100,
  "bonus_coins": 20,
  "reserved_coins": 0,
  "available_coins": 120
}
```

New chat turns use one published price schedule. The wallet ledger retains previously recorded transactions. The old membership, daily check-in and reward settings routes are retired.

### GET /api/billing/usage

Get the current user's cumulative and daily message counts, input tokens, output tokens, and total tokens. Authentication required.

**Response 200**

```json
{
  "total_messages": 126,
  "total_input_tokens": 620000,
  "total_output_tokens": 285000,
  "total_tokens": 905000,
  "today_messages": 8,
  "today_input_tokens": 24000,
  "today_output_tokens": 6200,
  "today_total_tokens": 30200
}
```

---

### GET /api/billing/usage/daily

Get the current user's daily aggregated token usage. Authentication required.

**Response 200**

```json
[
  {
    "date": "2026-05-06",
    "msg_count": 12,
    "input_tokens": 24000,
    "output_tokens": 6200,
    "total_tokens": 30200,
    "official_model_charge_coins": 0.36
  }
]
```

---

### POST /api/billing/recharge/orders

Create a recharge order and return the Epay checkout URL. Authentication required.

**Request Body**

```json
{
  "amount_coins": "50.00",
  "pay_type": "alipay"
}
```

**Response 200**

```json
{
  "pay_url": "https://pay.example.com/...",
  "order": {
    "id": "order-uuid",
    "user_id": "550e8400-e29b-41d4-a716-446655440000",
    "trade_id": "rc1770000000000123456",
    "provider": "epay",
    "provider_trade_id": null,
    "pay_type": "alipay",
    "amount_coins": 50,
    "pay_url": "https://pay.example.com/...",
    "status": "pending",
    "paid_at": null,
    "notified_at": null,
    "created_at": "2026-04-27T10:00:00.000Z",
    "updated_at": "2026-04-27T10:00:00.000Z"
  }
}
```

---

### GET /api/billing/recharge/orders

Get the current user's recent recharge orders. Authentication required.

---

### GET /api/billing/recharge/stats

Get the current user's recharge statistics. Authentication required.

**Response 200**

```json
{
  "total_paid_orders": 3,
  "total_recharge_coins": 150,
  "last_paid_at": "2026-04-27T10:00:00.000Z"
}
```

---

### POST /api/billing/recharge/orders/:tradeId/sync

Actively query Epay after payment and reconcile the wallet credit. Authentication required.

---

### GET/POST /api/billing/recharge/notify

Epay asynchronous notification endpoint. No login required. After verifying the signature and matching the amount, credit the wallet idempotently and return plain text `success`.

The recharge switch, amount range, Epay gateway, merchant ID, and key are stored in database table
`recharge_payment_config`. The server generates the asynchronous notification and post-payment return URLs from
`PUBLIC_API_BASE_URL` / `PUBLIC_WEB_BASE_URL`, the compatibility variable `PUBLIC_BASE_URL`,
or the current request domain, and passes them to Epay when placing the order. For three-site deployments, `notify_url`
must point to the API site and `return_url` to the www site.

---

### GET /api/billing/transactions

Get the current user's recent wallet transactions. Authentication required.

---

### POST /api/billing/reset

Soft-reset the current user's data by scope. Authentication required. `scope` supports `all`, `messages`, `memories`, and `tasks`, defaulting to `all`.

---

## API keys and Open API

V2 does not mount the legacy `/api/api-keys` and `/api/v1` routes.

## Health checks

### GET /api/health

No authentication required.

**Response 200**

```json
{ "status": "ok" }
```

### GET /api/ready

No authentication required. Checks PostgreSQL and Redis connections; returns `503` if either dependency is unavailable.

**Response 200**

```json
{
  "status": "ready",
  "checks": {
    "postgres": "ok",
    "redis": "ok"
  }
}
```

---

## Admin system configuration

> All endpoints below use `/api/admin/*` and require the `X-Admin-Key` request header.
> `MANAGER_KEY` has full access; `USER_MANAGER_KEY` allows only user-management and message modules.

### POST /api/admin/verify

Verify an admin key and return the current admin identity.

**Response**

```json
{
  "success": true,
  "role": "owner",
  "scopes": ["admin:*"],
  "home_path": "/overview"
}
```

### GET /api/admin/stats

Read global statistics, optionally filtered by recharge date range. The dashboard and user responses omit membership and plan data. Older ledger transactions remain readable.

### GET /api/admin/runtime-status

The owner sees the process count in `localAgents`, local capacity in `localProcessLimit`, and local listener IDs and pending turns in `ipc.listenerAccounts` and `ipc.pendingAiChatCount`. The shared Redis gate reports `concurrency.activeSlots`, `concurrency.limit` and `concurrency.waiters`. Account waits and process startup happen before this gate. See [runtime defaults](runtime-configuration.md).

### GET /api/admin/system-config

Returns `{ "model": { ... }, "thinking_level": "medium", "nodes": [ ... ] }`. The model describes the public pool alias and common prices. Nodes include the read-only `is_primary` role, connection metadata, enabled state, weight, `has_secret`, `failure_count` and `cooldown_until`. The overview omits credential values. An unconfigured pool has an empty nodes list.

### GET /api/admin/system-config/model/:id/key

The owner editor requests the selected model’s current `api_key` and pool `revision` when opened. The response has `Cache-Control: private, no-store`. A removed node returns 404. When the key is unchanged, the editor omits it from the update.

### GET /api/admin/recharge-config

The owner editor displays the saved merchant query key, merchant private key and platform public key directly. The server generates `notify_url` and `return_url`. The read and update responses use `Cache-Control: private, no-store`.

### PUT /api/admin/recharge-config

Update recharge configuration. Callback URLs are generated by the server and do not need to be submitted.

**Request Body**

```json
{
  "enabled": true,
  "min_coins": "1.00",
  "max_coins": "1000.00",
  "epay_url_prefix": "https://pay.example.com/",
  "epay_platform_id": 1001,
  "epay_merchant_private_key": "-----BEGIN PRIVATE KEY-----...",
  "epay_platform_public_key": "-----BEGIN PUBLIC KEY-----...",
  "epay_merchant_key": "query-secret"
}
```

### PUT /api/admin/system-config/model

Saves the paid pool name, common token prices, thinking level and complete node list in one transaction. Concurrent writers share its pool lock. New clients supply `revision` from the overview to reject a stale draft.

**Request Body**

```json
{
  "display_name": "Official model pool",
  "thinking_level": "medium",
  "input_token_price_per_million_coins": 200,
  "output_token_price_per_million_coins": 800,
  "nodes": [
    {
      "id": "existing-node-id",
      "display_name": "Provider A",
      "pi_api": "openai-responses",
      "base_url": null,
      "model_name": "provider-model-id",
      "api_key": "<provider-api-key>",
      "context_window_tokens": 128000,
      "enabled": true,
      "weight": 3
    }
  ]
}
```

- `nodes`: one retained primary node plus 0–19 child nodes. On first configuration the first submitted node becomes primary. Subsequent saves must include its existing `id`; omission is rejected with HTTP 400. Omit `id` to add a child, or omit an existing child from the list to remove it. Reordering does not replace the primary. Historical model rows and credential references remain intact.
- `weight`: integer 1–1000. Each model call selects among eligible nodes by weight and tries each candidate at most once.
- `pi_api`: `openai-completions`, `openai-responses`, `anthropic-messages`, or `google-generative-ai`. Different models and protocols may share a pool.
- `api_key`: required to enable an unconfigured node; omit or leave blank to preserve its credential. Changing protocol, endpoint or authentication mode requires a new credential.
- `auth_mode`: optional; must match the protocol. Anthropic supports `anthropic_api_key` and `claude_code_oauth_token`.
- `context_window_tokens`: `null` or `0` uses automatic detection; an explicit value must be 8192–2000000. Requests use the smallest capacity among enabled, configured nodes.
- `thinking_level`: `off`, `minimal`, `low`, `medium`, `high`, or `xhigh`, applied to all new website turns.
- Public token prices are common to the pool and captured at admission. Failover does not change the admitted prices.

Existing installations enroll only their previously configured official model and preserve its public alias and prices. User custom-provider endpoints remain removed. Provider failures trigger shared cooldown and failover before response content is published; cancellation and input errors do not trigger failover. See [Official model pool](official-model-pool.md) for timeout, recovery and billing boundaries.

V2 accepts a complete node list. Omit a node's `id` to create it, or reuse the ID to edit it. Pass an enabled node's ID in `primary_node_id` to promote it. Keep at least one model enabled. The local launcher stores changes in the local database. Changing an existing provider address, protocol or authentication method requires a new key. The owner overview returns only `has_secret` for credential status.

The legacy `/system-config/providers`, `/system-config/runtime`, and `/system-config/model-billing` mutation endpoints remain removed.

### Other admin endpoints

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/admin/users` | User list and usage overview |
| POST | `/api/admin/users` | Create a user directly as an administrator |
| GET | `/api/admin/users/:id` | User details |
| GET | `/api/admin/users/:id/transactions` | User wallet transactions |
| POST | `/api/admin/users/:id/balance/grant` | Grant bonus balance |
| POST | `/api/admin/users/:id/balance/adjust` | Adjust recharge balance |
| GET | `/api/admin/users/:id/balance/grants` | User bonus-balance records |
| DELETE | `/api/admin/users/:id/logs` | Delete user conversation logs |
| DELETE | `/api/admin/users/:id` | Delete a user |
| GET | `/api/admin/billing/reservations` | Query billing reservations |
| POST | `/api/admin/billing/reconcile` | Reconcile stale billing reservations |
| GET | `/api/admin/messages` | Search messages as an administrator |
| GET | `/api/admin/chat-sessions` | Search sessions as an administrator |
| POST | `/api/admin/chat-sessions/pi-sessions/cleanup` | Clean up Pi session files |
| GET | `/api/admin/agent` | Current instruction revision and up to 20 historical entries |
| PUT | `/api/admin/agent` | Save `{identity, instructions, style, tools, interpretation, revision}`. A stale revision returns 409 |
| GET | `/api/admin/provider-costs` | Thirty-day metered revenue, per-purpose supplier costs, missing usage or rates, and node prices |
| PUT | `/api/admin/provider-costs/:id` | Save `{input, output, revision}` from the current model configuration. Values are credits per million tokens and apply to future usage only |
| GET | `/api/admin/skills/custom/:id/activity` | Scope, priority, revision and up to 25 recent file operations |
| PUT | `/api/admin/skills/custom/:id/routing` | Save `{scope, priority, revision}` with priority 0–100 and initial revision 0 |
| POST | `/api/admin/skills/custom/:id/preview` | Preview a saved site draft with `{revision, question, reference?}` on the primary provider, outside chat billing |
| POST | `/api/admin/skills/custom/:id/rollback` | Set `revision` as the release if `expected` matches the active release, retaining the draft |
| GET | `/api/admin/skills/custom` | Search custom Skills as an administrator |
| GET | `/api/admin/skills/custom/:id` | Current skill content, database storage metadata, and recent revision history |
| DELETE | `/api/admin/skills/custom/:id` | Move an interpretation skill to trash and withdraw its release. Supply `{revision_id}` from the current draft, or `null` for an unimported skill. Stale edits return 409 |
| GET | `/api/admin/skills/trash` | List owner-deleted skills by `trashed_at`, newest first |
| POST | `/api/admin/skills/custom/:id/restore` | Return the skill and its saved revisions to the catalog, with no active release |
| GET | `/api/admin/skills/global` | List global system chart switches |
| POST | `/api/admin/skills/global/:name/enable` or `/disable` | Toggle a registered chart tool |
| POST | `/api/admin/skills/drafts` | Save `{name, files, existing?: {id, baseRevision}}` as an immutable site revision. Omit `existing` for a new draft or a copy of a historical skill |
| PUT | `/api/admin/skills/custom/:id/release` | Pin the current `revision_id` for future requests, or withdraw it using `null` |

The custom skill list returns summary metadata without file bodies or revision arrays. Its `storage` object includes the persisted content state, current revision ID and save time, format version, revision and file counts, and legacy import status, diagnostic code, and last check time. A current database revision takes precedence over historical import outcomes when determining the displayed storage state. Enabled and visibility flags remain independent.

The detail endpoint returns the same metadata, the current revision's `files`, and metadata for the latest 20 revisions in `revisions`. File counts, text length, timestamps, and revision identity are read in the same SQL snapshot. These endpoints report PostgreSQL state; they do not measure runtime cache readiness or database replication lag. The list displays the source and release status. Only `released_revision_id` controls which version is visible to chat.

---

## Common error format

All error responses use a consistent format:

```json
{ "error": "Error description" }
```

| HTTP status | Meaning |
| ----------- | ------------------- |
| 400 | Invalid request parameters |
| 401 | Not logged in or token expired |
| 403 | Permission denied |
| 404 | Resource not found |
| 500 | Internal server error |

---

## Environment variables

| Variable | Default | Description |
| --------------------------- | ----------------------- | ---------------------------------- |
| `API_PORT` | 3000 | API listen port |
| `API_HOST` | 0.0.0.0 | API listen address |
| `PUBLIC_BASE_URL` | - | Public base URL for generating payment callback URLs |
| `PUBLIC_API_BASE_URL` | - | Public API URL for generating payment notification `notify_url` |
| `PUBLIC_WEB_BASE_URL` | - | Public www URL for generating post-payment `return_url` |
| `DATABASE_URL` | - | PostgreSQL connection URL |
| `REDIS_URL` | - | Redis connection URL |
| `JWT_SECRET` | - | JWT signing secret; must be strongly random |
| `MANAGER_KEY` | - | Admin authentication key; must be strongly random if supplied |
| `USER_MANAGER_KEY` | - | User-manager key granting access only to user and message modules; must be strongly random if supplied |
| `ALLOWED_ORIGINS` | - | Production CORS allowlist; must include www and admin origins in three-site deployments |
| `NODE_ENV` | - | Set to `production` in production |
| `LOCAL_AGENT_ENTRY_MODE` | `auto` | Local agent-runtime entry selection: `auto` / `src` / `dist` |
| `LOCAL_AGENT_NODE_MAX_OLD_SPACE_MB` | - | V8 old-space limit for agent-runtime children; `128` recommended for a 2 GB server |
| `BILLING_RESERVATION_STALE_MS` | `2400000` | Age at which a billing reservation is considered stale |
| `TRACE_RETENTION_DAYS` | `7` | Retention days for `conversation_log_payloads.trace_events` |
| `FATECLAW_TEXT_SKILLS_DIR`  | `.fateclaw/text-skills` | Rebuildable user skill cache and legacy backfill root |
| `FATECLAW_PI_SESSION_DIR` | - | Directory for agent-runtime Pi session files |
| `LOG_LEVEL` | `info` | Server log level |
| `LOG_PRETTY` | Enabled by default outside production | `1` forces pino-pretty on; `0` forces it off |

Model providers are primarily configured in the database through admin `/api/admin/system-config`. AI requests consume the host-supplied `llmRuntime` and do not rely on process-level model keys.
See [V2 runtime defaults](runtime-configuration.md) for execution and maintenance behavior.
