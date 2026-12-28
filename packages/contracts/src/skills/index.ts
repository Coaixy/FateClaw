export interface TextSkillBundleFileDto {
  path: string;
  content: string;
}

export interface AdminSkillRevisionDto {
  id: string;
  created_at: string;
  format_version: number;
  checksum: string;
  file_count: number;
  content_length: number;
}

export interface SiteSkillSummaryDto {
  id: string;
  skill_name: string;
  description: string;
  catalogue_description: string;
  current_revision_id: string;
  released_revision_id: string | null;
  revision_created_at: string;
  revision_count: number;
  checksum: string;
  format_version: number;
  file_count: number;
  content_length: number;
  trashed_at: string | null;
  created_at: string;
  updated_at: string;
}
export interface SiteSkillDto extends SiteSkillSummaryDto {
  files: TextSkillBundleFileDto[];
  revisions: AdminSkillRevisionDto[];
}
