import type { OkResponse } from '../common/api.js';

export const MAX_USER_SKILLS = 30;

export const MAX_SKILL_BUNDLE_FILES = 50;

export const MAX_SKILL_BUNDLE_FILE_LENGTH = 100_000;

export const MAX_SKILL_BUNDLE_TOTAL_LENGTH = 500_000;

export const MAX_SKILL_BUNDLE_ZIP_BYTES = 8 * 1024 * 1024;

export const SKILL_CATEGORIES = [
  '术数',
  '角色扮演',
  '分析',
  '写作',
  '效率工具',
  '学习',
  '娱乐',
  '通用',
] as const;

export type SkillCategoryDto = (typeof SKILL_CATEGORIES)[number];

export const DEFAULT_SKILL_CATEGORY: SkillCategoryDto = '通用';

export const DIVINATION_SKILL_CATEGORY: SkillCategoryDto = '术数';

export interface SkillBundleLimitsDto {
  max_files: number;
  max_file_chars: number;
  max_total_chars: number;
  max_zip_bytes: number;
}

export interface TextSkillBundleFileDto {
  path: string;
  content: string;
}

export interface UserCustomSkillDto {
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
  files: TextSkillBundleFileDto[];
  content_length: number;
  visibility: 'private' | 'link_shared' | 'shared';
  share_token: string | null;
  enabled: boolean;
  stat_subscriber_count: number;
  stat_view_count: number;
  created_at: string;
  updated_at: string;
}

export interface SubscribedSkillDto extends UserCustomSkillDto {
  subscription_id: string;
  subscription_enabled: boolean;
  author_label: string;
  has_direct_source: boolean;
  source_bundles: BundleSubscriptionSourceDto[];
}

export interface BundleSubscriptionSourceDto {
  id: string;
  name: string;
}

export interface UserSkillsResponseDto {
  own: UserCustomSkillSummaryDto[];
  subscribed: SubscribedSkillSummaryDto[];
}

export type UserCustomSkillSummaryDto = Omit<UserCustomSkillDto, 'files'>;
export type SubscribedSkillSummaryDto = Omit<SubscribedSkillDto, 'files'>;

export type SkillContentImportStatusDto =
  'pending' | 'missing' | 'mismatched' | 'invalid' | 'complete';

export interface AdminSkillStorageDto {
  state: 'stored' | 'pending' | 'missing' | 'mismatched' | 'invalid';
  current_revision_id: string | null;
  revision_created_at: string | null;
  format_version: number | null;
  revision_count: number;
  file_count: number;
  import_status: SkillContentImportStatusDto | null;
  import_error_code: string | null;
  import_checked_at: string | null;
}

export interface AdminSkillRevisionDto {
  id: string;
  created_at: string;
  format_version: number;
  checksum: string;
  file_count: number;
  content_length: number;
}

export interface AdminCustomSkillSummaryDto {
  catalogue_description: string;
  trashed_at?: string | null;
  import_scope?: 'public' | null;
  released_revision_id?: string | null;
  id: string;
  user_id: string | null;
  phone: string | null;
  skill_name: string;
  description: string;
  bundle_uri: string;
  checksum: string | null;
  install_status: UserCustomSkillDto['install_status'];
  content_length: number;
  visibility: UserCustomSkillDto['visibility'];
  share_token: string | null;
  enabled: boolean;
  created_at: string;
  updated_at: string;
  storage: AdminSkillStorageDto;
}

export interface AdminCustomSkillDto extends AdminCustomSkillSummaryDto {
  files: TextSkillBundleFileDto[];
  revisions: AdminSkillRevisionDto[];
}

export interface SharedSkillPreviewDto {
  id: string;
  skill_name: string;
  description: string;
  content_length: number;
  author_label: string;
}

export interface SharedSkillDetailDto extends SharedSkillPreviewDto {}

export type AdminSkillCommentStatusDto = 'pending' | 'approved' | 'rejected';

export interface AdminSkillCommentDto {
  id: string;
  skill_id: string;
  skill_name: string;
  user_id: string;
  user_phone: string | null;
  body: string;
  status: AdminSkillCommentStatusDto;
  pinned: boolean;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface AdminSkillCommentsResponseDto {
  items: AdminSkillCommentDto[];
}

export interface SkillShareResponseDto {
  share_token: string;
  skill: UserCustomSkillDto;
}

export interface SkillSubscriptionCreateResponseDto {
  id: string;
}

export interface SkillSubscriptionToggleResponseDto {
  enabled: boolean;
}

export type SkillAccessInviteTargetTypeDto = 'skill' | 'bundle';

export type SkillAccessInviteStatusDto =
  'active' | 'expired' | 'revoked' | 'used_up';

export interface CreateSkillAccessInviteRequestDto {
  target_type: SkillAccessInviteTargetTypeDto;
  target_id: string;
  max_redemptions?: number;
  expires_at?: string | null;
  note?: string;
}

export interface SkillAccessInviteDto {
  id: string;
  creator_id: string;
  target_type: SkillAccessInviteTargetTypeDto;
  target_id: string;
  token: string;
  max_redemptions: number;
  redeemed_count: number;
  expires_at: string | null;
  revoked_at: string | null;
  note: string;
  created_at: string;
  install_url: string;
  status: SkillAccessInviteStatusDto;
}

export interface SkillAccessInvitePreviewDto {
  token: string;
  target_type: SkillAccessInviteTargetTypeDto;
  status: SkillAccessInviteStatusDto;
  skill: SharedSkillPreviewDto | null;
  bundle: SharedBundlePreviewDto | null;
}

export interface SkillAccessInviteRedeemResultDto {
  target_type: SkillAccessInviteTargetTypeDto;
  subscribed_count: number;
  skipped_count: number;
  subscription_ids: string[];
}

export interface MarketSkillDto {
  id: string;
  skill_name: string;
  description: string;
  category: string;
  stat_subscriber_count: number;
  share_token: string | null;
  author_label: string;
}

export interface MarketBundleDto {
  id: string;
  name: string;
  description: string;
  skill_count: number;
  bundle_token: string;
  author_label: string;
}

export interface SkillBundleDto {
  id: string;
  user_id: string;
  name: string;
  description: string;
  skill_ids: string[];
  bundle_token: string | null;
  visibility: 'private' | 'link_shared' | 'shared';
  created_at: string;
  updated_at: string;
}

export interface BundleSkillPreviewDto {
  id: string;
  skill_name: string;
  description: string;
  content_length: number;
}

export interface SharedBundlePreviewDto {
  id: string;
  name: string;
  description: string;
  author_label: string;
  skills: BundleSkillPreviewDto[];
}

export interface BundleShareResponseDto {
  bundle_token: string;
  bundle: SkillBundleDto;
}

export interface BundleSubscribeResultDto {
  subscribed_count: number;
  skipped_count: number;
  subscription_ids: string[];
}

export interface BundleUnsubscribeResultDto {
  unsubscribed_count: number;
}

export interface SkillDeleteResponseDto extends OkResponse {}
