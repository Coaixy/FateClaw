export const cny = (amount: number | null) =>
  amount === null || !Number.isFinite(amount)
    ? '—'
    : '¥' +
      amount.toLocaleString('zh-CN', {
        minimumFractionDigits: 2,
        maximumFractionDigits: amount > 0 && amount < 0.01 ? 8 : 2,
      });

export function DeepSeekEstimate({ amount }: { amount: number | null }) {
  return (
    <section className="desk-panel owner-card grid min-h-56 content-center justify-items-center gap-5 text-center">
      <h1 className="text-[15px] text-muted" id="cost-caption">
        近 30 天 · DeepSeek 预估成本
      </h1>
      <output
        aria-labelledby="cost-caption"
        className="max-w-full text-[clamp(2rem,6vw,3.75rem)] leading-tight font-semibold tracking-tight text-ink tabular-nums"
      >
        {cny(amount)}
      </output>
    </section>
  );
}
