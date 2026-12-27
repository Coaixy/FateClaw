import { checkChartClaims } from '@fateclaw/contracts/chat';
import {
  chartEngine,
  chartReceipt,
  fingerprint,
} from '#modules/chat/chart-receipt';
import { getPaipanRegistryEntry } from '#modules/chat/paipan-registry';
import { executeInternalPaipan } from '#modules/chat/paipan-runtime';

const challenges: Record<string, [string, string]> = {
  'iching-paipan': ['三爻动。', '动爻'],
  'jingzhan-paipan': ['本卦为风雷益。', '本卦'],
  'bazi-paipan': ['日柱为甲子。', '日柱'],
  'ziwei-paipan': ['身宫在未宫。', '身宫'],
  'liuren-paipan': ['初传为午。', '初传'],
  'meihua-paipan': ['动爻在六爻。', '动爻'],
  'qimen-paipan': ['值符在乾六宫。', '值符'],
};
type Fixture = {
  input?: Record<string, unknown>;
  engine?: string;
  receipt?: string;
  facts?: string;
};
const recent = new Map<string, { key: string; result: Promise<boolean> }>();

// Only the seven built-in samples are evaluated. A fresh engine must
// reproduce the saved artifact and reject a known contradictory reading.
export async function checkQualitySample(
  dir: string,
  fixture: Fixture | null,
): Promise<boolean | null> {
  const skill = getPaipanRegistryEntry(dir);
  if (
    !skill ||
    !Object.hasOwn(challenges, dir) ||
    !fixture?.input ||
    !fixture.receipt ||
    !fixture.facts
  )
    return null;
  if (fixture.engine !== chartEngine) return false;
  const key = fingerprint(fixture);
  const cached = recent.get(dir);
  if (cached?.key === key) return cached.result;
  const { input, receipt, facts } = fixture;
  const result = (async () => {
    const { chartInput, artifactData } = await executeInternalPaipan({
      skill,
      input: structuredClone(input),
    });
    const checked = chartReceipt(dir, chartInput, artifactData);
    if (checked.receipt.digest !== receipt) return false;
    const verify = (text: string) =>
      checkChartClaims(text, { format: 'ink-v1', boardMessageId: dir }, [
        {
          source: 'official_paipan',
          sourceMessageId: dir,
          skill: dir,
          artifactData,
          promptText: checked.output,
        },
      ]);
    const [negative, field] = challenges[dir];
    return (
      !verify(facts.replaceAll(' · ', '。')) &&
      verify(negative)?.field === field
    );
  })().catch(() => {
    if (recent.get(dir)?.key === key) recent.delete(dir);
    return false;
  });
  recent.set(dir, { key, result });
  return result;
}
