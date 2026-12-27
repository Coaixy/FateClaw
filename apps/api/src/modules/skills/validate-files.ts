import type { TextSkillBundleFile } from '#shared/types';
import { SKILL_LIMITS as limits } from '#modules/system/runtime-policy';

export function parseBundleFilesPayload(
  files: unknown,
): TextSkillBundleFile[] | null {
  if (!Array.isArray(files)) return null;
  const parsed: TextSkillBundleFile[] = [];

  if (files.length > limits.maxFiles) {
    throw new Error(`技能文件数不超过 ${limits.maxFiles} 个`);
  }

  let totalLength = 0;
  for (const file of files) {
    if (!file || typeof file !== 'object') return null;
    const { path, content } = file as { path?: unknown; content?: unknown };
    if (typeof path !== 'string' || typeof content !== 'string') return null;
    if (content.length > limits.maxFileChars) {
      throw new Error(`单个文件内容不超过 ${limits.maxFileChars} 字`);
    }
    totalLength += content.length;
    parsed.push({ path, content });
  }
  if (totalLength > limits.maxTotalChars) {
    throw new Error(`技能总内容不超过 ${limits.maxTotalChars} 字`);
  }

  return parsed;
}
