export function cny(amount: number | null, detailed = false) {
  if (amount === null || !Number.isFinite(amount)) return '—';
  const precision =
    amount > 0 && amount < 0.01
      ? Math.min(8, Math.max(4, 3 - Math.floor(Math.log10(amount))))
      : detailed
        ? 4
        : 2;
  return (
    '¥' +
    amount.toLocaleString('zh-CN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: precision,
    })
  );
}
export const percent = (amount: number, total: number | null) =>
  total ? ((amount * 100) / total).toFixed(1) + '%' : '—';
export const calls = (count: number) => count.toLocaleString('zh-CN');
export const shortDate = (label: string) =>
  label.length === 5 ? label : label.slice(5).replace('-', '/');
const purposes: Record<string, string> = {
  chat: '对话',
  memory: '记忆',
  preview: '技能试读',
  health: '健康检查',
};
export function service(label: string) {
  if (!label.startsWith('deepseek-')) return purposes[label] ?? '其他';
  return label
    .slice(9)
    .split('-')
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(' ');
}
