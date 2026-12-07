# Issues

The user site exposes `/issues/` and a static-export-compatible detail page at `/issues/detail/?id=123`. Logged-in users create bug reports and feature requests, edit their own content, and comment. Owner administrators handle issues at the admin site's `/issues/` page.

## Moderation

Only owner administrators can access private account attribution. An account may have no phone number, and its profile does not establish legal identity. Closing an issue requires a reason and preserves the discussion. Use the lock to stop new comments and edits, hide content to remove it from public views, or mute an account to prevent new posts and edits.

The owner inbox marks an open, visible issue as awaiting a reply when it needs a visible official response. Participants receive in-site unread indicators for official activity. Opening the latest discussion marks the visible entries as read.

## Hosting

Set Fastify’s `TRUST_PROXY` to match the deployed proxy chain. Rate limits use the resolved client IP. The public issue renderer supports a limited subset of Markdown with HTTP(S) links.

## API

Public reads accept optional JWT authentication; invalid supplied credentials are rejected. Mutations require JWT authentication. All input is strictly validated.

| Method | Route | Behavior |
| --- | --- | --- |
| GET | `/api/issues` | Filters: `q`, `state`, `kind`, `label`, `mine=true`, `unread=true`, `page`, `page_size`; `unread_ids` lists the viewer's unread issues on the page |
| GET | `/api/issues/unread-count` | Authenticated viewer's `unread_count` |
| POST | `/api/issues` | Create: `title`, `body`, `kind`, `request_key` |
| GET | `/api/issues/:id` | Newest 50 timeline entries; `before` loads older entries |
| PATCH | `/api/issues/:id` | Author edits `title`, `body` |
| POST | `/api/issues/:id/comments` | Comment: `body`, `request_key` |
| PATCH | `/api/issues/:id/comments/:entryId` | Author edits `body` |
| GET | `/api/admin/issues` | Owner list, including hidden issues; `awaiting=true` filter; `awaiting_reply_ids` |
| GET | `/api/admin/issues/summary` | `awaiting_reply_count` |
| GET | `/api/admin/issues/:id` | Private detail, current page's identities and hidden-entry markers |
| PATCH | `/api/admin/issues/:id` | Set `state`, `close_reason`, `labels`, `locked`, `hidden` |
| POST | `/api/admin/issues/:id/comments` | Official reply: `body`, `request_key` |
| PATCH | `/api/admin/issues/:id/comments/:entryId` | Set `hidden` |
| PATCH | `/api/admin/issues/:id/participants/:participant` | Set account-wide issue `muted` |
