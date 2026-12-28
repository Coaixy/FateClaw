import type { SkillContextEntryDto } from '@fateclaw/contracts/chat';

import { validStoredReceipt } from './chart-receipt.js';
import { CHART_TITLES } from '@fateclaw/contracts/agent';
import { formatOfficialPaipan } from './paipan-formatters.js';

const USER_PASTED_BOARD_SKILL_PREFIX = 'user-pasted-board::';

export interface SessionBoardContextDto {
  versionId: string;
  source: 'official_paipan' | 'user_pasted_board';
  skill: string;
  generation?: number;
  artifactTitle?: string;
  promptText: string;
  artifactData?: unknown;
  createdAt?: string;
  selectedByUser?: boolean;
  isCurrent?: boolean;
}

function isUserPastedBoardSkill(skill: string): boolean {
  return skill.startsWith(USER_PASTED_BOARD_SKILL_PREFIX);
}

export function buildBoardContextFromEntry(
  version: { id: string; createdAt: string },
  entry: SkillContextEntryDto,
): SessionBoardContextDto | null {
  if (!validStoredReceipt(entry)) return null;
  if (Object.hasOwn(CHART_TITLES, entry.skill)) {
    const promptText = formatOfficialPaipan(entry.skill, entry.artifactData);
    if (!entry.receipt || !promptText) throw new Error('缺少排盘计算凭据');
    return {
      versionId: version.id,
      source: 'official_paipan',
      ...(entry.revision ? { generation: entry.revision.generation } : {}),
      skill: entry.skill,
      artifactTitle: entry.artifactTitle,
      promptText,
      artifactData: entry.artifactData,
      createdAt: version.createdAt,
    };
  }

  if (isUserPastedBoardSkill(entry.skill)) {
    const promptText = entry.output.trim();
    if (!promptText) return null;
    return {
      versionId: version.id,
      source: 'user_pasted_board',
      skill: entry.skill,
      artifactTitle: entry.artifactTitle,
      promptText,
      artifactData: entry.artifactData,
      createdAt: version.createdAt,
    };
  }

  return null;
}
