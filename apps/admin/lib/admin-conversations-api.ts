import { adminRequest } from './admin-http';
import type {
  AdminMessagesResponse,
  AdminChatSessionsResponse,
  AdminChatSessionDetailResponse,
} from './admin-api';

export const adminConversationsApi = {
  messages: (opts?: {
    user_id?: string;
    session_id?: string;
    limit?: number;
    offset?: number;
  }) => {
    const params = new URLSearchParams();
    if (opts?.user_id) params.set('user_id', opts.user_id);
    if (opts?.session_id) params.set('session_id', opts.session_id);
    if (opts?.limit) params.set('limit', String(opts.limit));
    if (opts?.offset) params.set('offset', String(opts.offset));
    const qs = params.toString();
    return adminRequest<AdminMessagesResponse>(
      `/api/admin/messages${qs ? `?${qs}` : ''}`,
    );
  },
  chatSessions: (opts?: {
    user_id?: string;
    limit?: number;
    offset?: number;
  }) => {
    const params = new URLSearchParams();
    if (opts?.user_id) params.set('user_id', opts.user_id);
    if (opts?.limit) params.set('limit', String(opts.limit));
    if (opts?.offset) params.set('offset', String(opts.offset));
    const qs = params.toString();
    return adminRequest<AdminChatSessionsResponse>(
      `/api/admin/chat-sessions${qs ? `?${qs}` : ''}`,
    );
  },
  chatSessionDetail: (sessionId: string) =>
    adminRequest<AdminChatSessionDetailResponse>(
      `/api/admin/chat-sessions/${encodeURIComponent(sessionId)}`,
    ),
};
