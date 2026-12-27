export function getJingzhanPrompt(skill: string): string | null {
  if (skill !== 'jingzhan-paipan' && skill !== 'user-pasted-board::经占') {
    return null;
  }
  return '这张盘采用周易经占，依据取辞规则和卦爻辞解读，与六爻纳甲分属不同方法。';
}
