import type { ModelPreflight } from '@fateclaw/contracts/model-settings';
export function ModelPreflightResult({ report }: { report: ModelPreflight }) {
  return (
    <section className="agent-field" aria-label="上下文预检" aria-live="polite">
      <h3>{report.ok ? '预检通过' : '预检未通过'}</h3>
      <div className="lf-runtime-strip">
        {report.checks.map(({ label, ok }) => (
          <span key={label}>
            {label}
            <b className={ok ? undefined : 'text-error'}>
              {ok ? '通过' : '阻塞'}
            </b>
          </span>
        ))}
      </div>
    </section>
  );
}
