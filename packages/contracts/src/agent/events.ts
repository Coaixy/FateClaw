export interface TurnProgress {
  type: 'progress';
  requestId?: string;
  text?: string;
  timestamp?: string;
  metadata?: {
    kind?: string;
    stage?: string;
    workflow?: string;
    tool_call_id?: string;
    tool_name?: string;
    tool_label?: string;
    tool_status?: 'running' | 'completed' | 'failed';
    tool_path?: string;
    query_text?: string;
    turn_index?: number;
    tool_result?: {
      query?: string;
      count?: number;
      items?: Array<{ title: string; url?: string; domain?: string }>;
      text?: string;
      truncated?: boolean;
    };
  };
}

export interface TurnResult {
  type: 'response';
  requestId?: string;
  sessionId?: string;
  userMessageId?: string;
  ownerUserId?: string;
  text?: string;
  status: 'success' | 'error';
  error?: string;
  publicErrorText?: string;
  publicReasonCode?: string;
  timestamp?: string;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  };
  model?: string;
  provider?: string;
  metadata?: unknown;
}
