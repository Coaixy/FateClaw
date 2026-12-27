import type { ModelPreflight } from '@fateclaw/contracts/model-settings';
export function ModelPreflightResult({ report }: { report: ModelPreflight }) {
  return (
    <section className="agent-field" aria-label="上下文预检" aria-live="polite">
      <h3>{report.ok ? '四类场景均可处理' : '存在无法处理的场景'}</h3>
      <span className="desk-muted">
        人格版本 {report.profile} ·
        离线估算，不发起请求或扣费。按节点显示预计输入、预留输出和窗口上限，未检查密钥与连通性。
      </span>
      {report.checks.map((check) => (
        <div key={check.label} className="lf-ops-row">
          <div>
            <b>
              {check.label} · {check.ok ? '通过' : '阻塞'}
            </b>
            {check.pairs > 0 && (
              <small>
                保留 {check.retained} / {check.pairs} 组历史问答
              </small>
            )}
            {check.nodes.map((n, i) => (
              <small key={i} className={n.fits ? '' : 'text-error'}>
                {n.name} · {n.estimated.toLocaleString()} +{' '}
                {n.output.toLocaleString()} / {n.window.toLocaleString()} ·{' '}
                {n.fits ? '可用' : '跳过，窗口不足'}
              </small>
            ))}
          </div>
        </div>
      ))}
      {!report.ok && (
        <p role="alert">
          请增大节点的上下文窗口，或精简人格指令与技能目录，再次检查后保存。
        </p>
      )}
    </section>
  );
}
