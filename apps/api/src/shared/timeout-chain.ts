import { AGENT_MAX_DURATION_MS } from '@fateclaw/contracts/agent';

// Allow the daemon to abort and deliver a result before reclaiming abandoned work.
// Session locks outlive the API deadline so late writes cannot overlap a new turn.
export const INBOX_STALL_WARN_MS = 5 * 60_000;
export const INBOX_STALL_FAIL_MS = AGENT_MAX_DURATION_MS + 2 * 60_000;
export const AI_CHAT_REQUEST_TIMEOUT_MS = AGENT_MAX_DURATION_MS + 5 * 60_000;
export const SESSION_PROCESSING_LOCK_TTL_SECONDS = Math.ceil(
  (AI_CHAT_REQUEST_TIMEOUT_MS + 5 * 60_000) / 1_000,
);
export const AI_CHAT_OUTBOX_ORPHAN_MS = 3 * 60_000;
