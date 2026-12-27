'use client';
import { useState } from 'react';
import { Button } from '@fateclaw/chat-ui/ui';
import {
  formatChartAnswer,
  questionChartInput,
} from '@fateclaw/contracts/chat';
import type { PaipanCatalogItem } from '@/features/paipan/api';
import dynamic from 'next/dynamic';
const PaipanSheet = dynamic(
  () => import('./paipan-sheet').then((m) => m.PaipanSheet),
  { ssr: false },
);

export function ChartAnswer({
  skill,
  preferenceOwner,
  item,
  value,
  disabled,
  change,
}: {
  skill: string;
  preferenceOwner?: string;
  item?: PaipanCatalogItem;
  value: string;
  disabled: boolean;
  change: (text: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const input = questionChartInput(skill, value);
  const initial = input
    ? {
        ...input,
        $useCurrentTime: !input.datetime && !input.solarDate,
        ...(input.coinTosses
          ? {
              method: 'coins',
              $tosses: input.coinTosses,
              coinTosses: undefined,
            }
          : {}),
        ...(input.timeMode ? { $liurenTimeMode: input.timeMode } : {}),
      }
    : undefined;
  return (
    <div className="space-y-2 py-2 text-sm">
      {value && (
        <p className="break-words">{formatChartAnswer(skill, value)}</p>
      )}
      {item ? (
        <Button
          variant="secondary"
          disabled={disabled}
          onClick={() => setOpen(true)}
        >
          {value ? '修改' : '填写'}
          {item.name}参数
        </Button>
      ) : (
        <p role="status">当前术数暂不可用，可改用文字回答。</p>
      )}
      {open && item && (
        <PaipanSheet
          open
          mode="pre-chat"
          catalog={[item]}
          catalogLoading={false}
          initialSkill={skill}
          preferenceOwner={preferenceOwner}
          lockSkill
          collect={{
            initial,
            onInput: (data) => {
              change(JSON.stringify(data));
              setOpen(false);
            },
          }}
          onCommitted={() => {}}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}
