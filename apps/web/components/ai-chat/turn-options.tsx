'use client';
import { useEffect, useState } from 'react';
import { BottomSheet, Button, SheetActions } from '@fateclaw/chat-ui/ui';
import type { MemoryPermission } from '@fateclaw/contracts/chat';
import type { TurnPermissionsDto } from '@fateclaw/contracts/profile';
import { profileApi } from '@/features/profile/api';
import type { PaipanCatalogItem } from '@/features/paipan/api';
import { useI18n } from '@fateclaw/chat-ui/lib/i18n';
import { chartLabel } from './chart-catalog';

export type TurnOptions = {
  chartMode?: 'new';
  newChartPair?: [string, string];
  memoryAction?: MemoryPermission;
  skipMemory?: boolean;
};

export function TurnOptionsSheet({
  charts,
  temporary,
  value,
  hasBoard,
  close,
  apply,
}: {
  charts: PaipanCatalogItem[];
  temporary: boolean;
  value: TurnOptions | undefined;
  hasBoard: boolean;
  close: () => void;
  apply: (options?: TurnOptions) => void;
}) {
  const { t } = useI18n();
  const [mode, setMode] = useState(
    value?.newChartPair ? 'pair' : (value?.chartMode ?? 'auto'),
  );
  const [pair, setPair] = useState<[string, string]>(
    () =>
      value?.newChartPair ?? [
        charts[0]?.skill ?? '',
        charts[1]?.skill ?? charts[0]?.skill ?? '',
      ],
  );
  const [memory, setMemory] = useState<'default' | 'skip' | MemoryPermission>(
    value?.skipMemory ? 'skip' : (value?.memoryAction ?? 'default'),
  );
  const [permissions, setPermissions] = useState<TurnPermissionsDto>();
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (temporary) return;
    const controller = new AbortController();
    void profileApi
      .turnPermissions(controller.signal)
      .then((permissions) => {
        if (!controller.signal.aborted) setPermissions(permissions);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, [temporary, retry]);
  const blocked =
    memory !== 'default' &&
    memory !== 'skip' &&
    !(memory === 'soul' ? permissions?.soul : permissions?.memory);
  const invalidPair =
    mode === 'pair' && pair.some((id) => !charts.some((c) => c.skill === id));
  function submit() {
    if (blocked || invalidPair) return;
    const options: TurnOptions = {};
    if (!hasBoard && mode !== 'auto') {
      options.chartMode = 'new';
      if (mode === 'pair') options.newChartPair = pair;
    }
    if (!temporary && memory !== 'default') {
      if (memory === 'skip') options.skipMemory = true;
      else options.memoryAction = memory;
    }
    apply(Object.keys(options).length ? options : undefined);
  }
  return (
    <BottomSheet
      open
      size="md"
      title={t('letfate.turnOptions')}
      closeLabel={t('letfate.close')}
      onClose={close}
      footer={
        <SheetActions>
          <Button variant="secondary" onClick={() => apply()}>
            {t('letfate.turnDefaults')}
          </Button>
          <Button disabled={blocked || invalidPair} onClick={submit}>
            {t('letfate.updateTurn')}
          </Button>
        </SheetActions>
      }
    >
      <div className="lf-turn-choices">
        <p className="text-sm text-muted">{t('letfate.turnOnce')}</p>
        {hasBoard ? (
          <p>{t('letfate.usePicker')}</p>
        ) : (
          charts.length > 0 && (
            <fieldset>
              <legend>{t('letfate.chartAction')}</legend>
              <div className="lf-mode-buttons">
                {(['auto', 'new', 'pair'] as const).map((key) => (
                  <button
                    type="button"
                    key={key}
                    aria-pressed={mode === key}
                    onClick={() => setMode(key)}
                  >
                    {t(
                      key === 'auto'
                        ? 'letfate.automatic'
                        : key === 'new'
                          ? 'letfate.newChart'
                          : 'letfate.twoNew',
                    )}
                  </button>
                ))}
              </div>
              {mode === 'pair' && (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    {pair.map((current, index) => (
                      <label key={index}>
                        {t(
                          index === 0
                            ? 'letfate.firstBoard'
                            : 'letfate.secondBoard',
                        )}
                        <select
                          className="ui-input"
                          value={current}
                          onChange={(event) =>
                            setPair(
                              index === 0
                                ? [event.target.value, pair[1]]
                                : [pair[0], event.target.value],
                            )
                          }
                        >
                          {charts.map((item) => (
                            <option value={item.skill} key={item.skill}>
                              {chartLabel(item, t)}
                            </option>
                          ))}
                        </select>
                      </label>
                    ))}
                  </div>
                  <p className="text-sm text-muted">
                    {t('letfate.newPairHint')}
                  </p>
                </>
              )}
            </fieldset>
          )
        )}
        {temporary ? (
          <p>{t('letfate.temporaryNote')}</p>
        ) : (
          <fieldset>
            <legend>{t('letfate.privacy')}</legend>
            <div className="lf-permissions">
              {(
                [
                  'default',
                  'skip',
                  'remember',
                  'update',
                  'forget',
                  'soul',
                ] as const
              ).map((key) => {
                const disabled =
                  key !== 'default' &&
                  key !== 'skip' &&
                  !(key === 'soul' ? permissions?.soul : permissions?.memory);
                return (
                  <label key={key}>
                    <input
                      type="radio"
                      name="turn-memory"
                      value={key}
                      disabled={disabled}
                      checked={memory === key}
                      onChange={() => setMemory(key)}
                    />
                    <span>
                      {t(
                        'letfate.' +
                          (key === 'default'
                            ? 'asConfigured'
                            : key === 'skip'
                              ? 'noContext'
                              : key),
                      )}
                    </span>
                  </label>
                );
              })}
            </div>
            {error ? (
              <div role="alert">
                {t('letfate.optionFailure')}
                <Button
                  variant="ghost"
                  onClick={() => {
                    setError(false);
                    setRetry((n) => n + 1);
                  }}
                >
                  {t('history.retry')}
                </Button>
              </div>
            ) : !permissions ? (
              <p role="status">{t('common.loading')}</p>
            ) : (
              <p className="text-sm text-muted">
                {t('letfate.permissionHint')}
              </p>
            )}
          </fieldset>
        )}
      </div>
    </BottomSheet>
  );
}
