'use client';
import type { ChartMode, MemoryPermission } from '@fateclaw/contracts/chat';

export const memoryActions: Record<MemoryPermission, string> = {
  remember: '保存本轮原话',
  update: '更正一条记忆',
  forget: '遗忘一条记忆',
  soul: '修改长期表达偏好',
};
export const chartModes: Record<ChartMode, string> = {
  read: '只读，不起新盘',
  new: '新建，不沿用旧盘',
};
export function TurnPermissions({
  mode,
  changeMode,
  bound,
  memory,
  changeMemory,
  off,
  skip,
  temporary,
}: {
  mode?: ChartMode;
  changeMode: (mode?: ChartMode) => void;
  bound: boolean;
  memory?: MemoryPermission;
  changeMemory: (value?: MemoryPermission) => void;
  off: boolean;
  skip: (v: boolean) => void;
  temporary: boolean;
}) {
  return (
    <div className="col-span-full space-y-2 border-t border-hairline pt-2 text-sm">
      {!bound && (
        <label className="flex min-h-11 items-center justify-between gap-2">
          本轮排盘
          <select
            value={mode ?? ''}
            className="max-w-[70%] rounded-lg border border-hairline bg-surface-card p-2"
            onChange={(e) =>
              changeMode((e.target.value as ChartMode) || undefined)
            }
          >
            <option value="">按本轮提问</option>
            {Object.entries(chartModes).map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </select>
        </label>
      )}
      {!temporary && (
        <>
          <label className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              checked={off}
              onChange={(e) => {
                skip(e.target.checked);
                if (e.target.checked) changeMemory();
              }}
            />
            本轮不读取或写入跨对话记忆
          </label>
          {!off && (
            <>
              <label className="flex min-h-11 items-center justify-between gap-2">
                允许本轮操作
                <select
                  className="max-w-[65%] rounded-lg border border-hairline bg-surface-card p-2"
                  value={memory ?? ''}
                  onChange={(e) =>
                    changeMemory(
                      (e.target.value as MemoryPermission) || undefined,
                    )
                  }
                >
                  <option value="">不允许手动修改</option>
                  {Object.entries(memoryActions).map(([v, label]) => (
                    <option key={v} value={v}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <p className="text-xs leading-relaxed text-muted">
                仅对下一条普通提问生效。请在消息中明确说明操作和对象。自动学习仍按记忆设置执行。
              </p>
            </>
          )}
        </>
      )}
    </div>
  );
}
