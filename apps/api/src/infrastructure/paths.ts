import { seedOfficialSkills } from './db.js';
import { logger } from './logger.js';
import { listPaipanRegistry } from '#modules/chat/paipan-registry';

export async function seedOfficialSkillsFromRegistry(): Promise<void> {
  const names = listPaipanRegistry().map((board) => board.name);

  await seedOfficialSkills(names);
  logger.info({ count: names.length }, '系统排盘开关已同步到数据库');
}
