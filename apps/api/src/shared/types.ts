import type { MembershipPlanKey } from '@fateclaw/contracts/membership';

export type UserRole = 'consumer' | 'creator' | 'both' | 'admin';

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
  soul_content?: string;
  soul_edit_enabled?: boolean;
  created_at: string;
}

export type BalanceGrantSource =
  'new_user_gift' | 'sign_in' | 'gift_code' | 'admin_grant' | 'promotion';

export type BalanceGrantStatus = 'active' | 'exhausted' | 'expired' | 'revoked';

export interface MembershipConfig {
  id: MembershipPlanKey;
  enabled: boolean;
  name: string;
  monthly_price_coins: number;
  display_price_coins: number;
  updated_at: string;
}

export type UserMembershipStatus = 'active' | 'cancelled';

export interface UserMembership {
  user_id: string;
  plan_key: MembershipPlanKey;
  status: UserMembershipStatus;
  current_period_start: string;
  current_period_end: string;
  created_at: string;
  updated_at: string;
}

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

export interface UserCustomSkill {
  id: string;
  user_id: string;
  skill_name: string;
  dir_name: string;
  description: string;
  category: string;
  version: string;
  bundle_uri: string;
  checksum: string | null;
  revision_id: string | null;
  format_version: number | null;
  install_status: 'installed' | 'missing' | 'error';
  acl: Record<string, unknown>;
  billing_policy: Record<string, unknown>;
  audit_metadata: Record<string, unknown>;
  files: TextSkillBundleFile[];
  content_length: number;
  visibility: 'private' | 'link_shared' | 'shared';
  share_token: string | null;
  enabled: boolean;
  stat_subscriber_count: number;
  stat_view_count: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface UserSkillSubscription {
  id: string;
  subscriber_id: string;
  skill_id: string;
  has_direct_source: boolean;
  source_kind: 'share' | 'bundle_share' | 'invite' | 'bundle_invite';
  status: 'active' | 'expired' | 'cancelled';
  enabled: boolean;
  expires_at: string | null;
  started_at: string;
  subscribed_at: string;
}

export type SkillCommentStatus = 'pending' | 'approved' | 'rejected';

export interface SkillComment {
  id: string;
  skill_id: string;
  user_id: string;
  body: string;
  status: SkillCommentStatus;
  pinned: boolean;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
}

export type SkillAccessInviteTargetType = 'skill' | 'bundle';

export interface SkillAccessInvite {
  id: string;
  creator_id: string;
  target_type: SkillAccessInviteTargetType;
  target_id: string;
  token: string;
  max_redemptions: number;
  redeemed_count: number;
  expires_at: string | null;
  revoked_at: string | null;
  note: string;
  created_at: string;
}

export interface SkillBundle {
  id: string;
  user_id: string;
  name: string;
  description: string;
  skill_ids: string[];
  bundle_token: string | null;
  visibility: 'private' | 'link_shared' | 'shared';
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface Account {
  id: string;
  user_id: string;
  name: string;
  bot_token: string;
  base_url: string;
  get_updates_buf: string;
  enabled: boolean;
  created_at: string;
  owner_id: string | null;
}

export interface NewMessage {
  id: string;
  account_id: string;
  user_id?: string | null;
  sender: string;
  sender_name: string;
  content: string;
  timestamp: string;
  is_from_me?: boolean;
  is_bot_message?: boolean;
  tool_context?: string | null;
  session_id?: string | null;
  metadata?: unknown;
}

export interface ChatSession {
  memory_context_generation?: number;
  model_pool_key?: 'official' | 'benefit';
  id: string;
  user_id: string | null;
  account_id: string;
  title: string;
  share_active?: boolean;
  share_token?: string | null;
  share_created_at?: string | null;
  share_through_sequence?: string | null;
  pi_session_archived_at?: string | null;
  pi_session_archive_reason?: 'soft_deleted' | 'inactive' | string | null;
  pi_session_archive_payload?: unknown;
  pi_session_archive_restored_at?: string | null;
  client_id?: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface ClientProfile {
  id: string;
  user_id: string;
  name: string;
  gender: string | null;
  solar_date: string | null;
  hour: number | null;
  minute: number | null;
  birthplace: string | null;
  notes: string | null;
  tags: string[];
  status: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface WechatChatSessionLink {
  account_id: string;
  sender_hash: string;
  user_id: string;
  session_id: string;
  created_at: string;
  updated_at: string;
  last_used_at: string;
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
  priority: number;
  base_url: string | null;
  model_name: string;
  api_key_secret_key: string | null;
  input_token_price_per_million_coins: number;
  output_token_price_per_million_coins: number;
  extra_json: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}
