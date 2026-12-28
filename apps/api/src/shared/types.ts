export type UserRole = 'consumer' | 'admin';

export interface User {
  id: string;
  phone: string | null;
  phone_verified: boolean;
  password_hash: string | null;
  auth_token_version?: number;
  role: UserRole;
  purchased_coins: number;
  bonus_coins: number;
  reserved_coins: number;
  created_at: string;
}

export type BalanceGrantSource =
  'new_user_gift' | 'sign_in' | 'gift_code' | 'admin_grant' | 'promotion';

export type BalanceGrantStatus = 'active' | 'exhausted' | 'expired' | 'revoked';

export interface BalanceGrant {
  id: string;
  user_id: string;
  source: BalanceGrantSource | string;
  granted_by: string | null;
  amount_coins: number;
  remaining_coins: number;
  note: string | null;
  expires_at: string | null;
  status: BalanceGrantStatus;
  created_at: string;
  updated_at: string;
}

export interface TextSkillBundleFile {
  path: string;
  content: string;
}

export interface NewMessage {
  id: string;
  user_id: string;
  session_id: string;
  session_sequence?: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  chart_version_id?: string | null;
  artifacts?: import('@fateclaw/contracts/chat').SkillContextEntryDto[];
  metadata?: unknown;
}

export interface ChatSession {
  memory_context_generation?: number;
  id: string;
  user_id: string;
  temporary: boolean;
  title: string;
  share_active?: boolean;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export type ModelProviderType =
  | 'openai-completions'
  | 'openai-responses'
  | 'anthropic-messages'
  | 'google-generative-ai';

export { PI_THINKING_LEVELS } from '@fateclaw/contracts/agent';
export type { PiThinkingLevel } from '@fateclaw/contracts/agent';

export interface OfficialModelConfig {
  id: string;
  model_key: string;
  pi_api: ModelProviderType;
  display_name: string;
  enabled: boolean;
  base_url: string | null;
  model_name: string;
  auth_mode: import('@fateclaw/contracts/model-settings').ModelAuthModeDto;
  context_window_tokens: number | null;
  created_at: string;
  updated_at: string;
}
