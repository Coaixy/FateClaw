import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

import {
  DEFAULT_SKILL_CATEGORY,
  DIVINATION_SKILL_CATEGORY,
} from '@fateclaw/contracts/skills';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const CATEGORY_ALIASES_PATH_CANDIDATES = [
  path.resolve(MODULE_DIR, '../../shared/category-aliases.json'),
  path.resolve(
    MODULE_DIR,
    '../../../../../packages/backend-shared/assets/category-aliases.json',
  ),
];
const CATEGORY_ALIASES_PATH =
  CATEGORY_ALIASES_PATH_CANDIDATES.find((candidate) =>
    fs.existsSync(candidate),
  ) ?? CATEGORY_ALIASES_PATH_CANDIDATES[0];
const KEYWORD_TO_CATEGORY: Record<string, string> = JSON.parse(
  fs.readFileSync(CATEGORY_ALIASES_PATH, 'utf-8'),
);

export function normalizeCategory(text: string): string | null {
  const sorted = Object.entries(KEYWORD_TO_CATEGORY).sort(
    (a, b) => b[0].length - a[0].length,
  );
  for (const [keyword, category] of sorted) {
    if (text.includes(keyword)) {
      return category;
    }
  }
  return null;
}

export function deriveSkillCategory(name: string, description: string): string {
  return normalizeCategory(`${name} ${description}`)
    ? DIVINATION_SKILL_CATEGORY
    : DEFAULT_SKILL_CATEGORY;
}
