import { it, vi, expect } from 'vitest';
import type { TurnRequest } from '@fateclaw/contracts/agent';
import { buildSharedMaterials } from '#agent/pi-runtime/context-layer';
it('bounds unrelated board manifests while retaining a selected source outside the first page', async () => {
  const input = { memoryScope: { profileEnabled: true } } as TurnRequest;
  input.sessionBoardContexts = Array.from({ length: 80 }, (_, i) => ({
    source: 'official_paipan',
    versionId: 'board-' + i,
    skill: 'bazi-paipan',
    promptText: '正文' + i + '。' + '甲'.repeat(900),
    isCurrent: i === 70,
    selectedByUser: i === 70,
  }));
  const result = await buildSharedMaterials({
    input,
    soulStore: {
      read: vi.fn(async () => ''),
      update: vi.fn(),
      canEdit: vi.fn(),
    },
    soulEditEnabled: false,
  });
  expect(result.materials).toContain('正文70。');
  expect(result.materials).not.toContain('正文69。');
  expect(result.materials.length).toBeLessThan(6000);
});
