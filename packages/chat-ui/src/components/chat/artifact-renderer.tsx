'use client';

import dynamic from 'next/dynamic';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { Copy, Maximize2 } from 'lucide-react';

import type { SkillContextEntryDto as SkillContextEntry } from '@fateclaw/contracts/chat';
import { ChartErrorBoundary } from '../charts/chart-error-boundary';
import { Button } from '../ui/button';
import { useI18n } from '../../lib/i18n';
import { useToast } from '../../lib/use-toast';
import { cn } from '../../utils/chart/cn';
import { ArtifactViewer } from './artifact-viewer';
import { ResponsiveArtifactFrame } from './responsive-artifact-frame';
import { parseVisualizationArtifact } from '@fateclaw/contracts/visualization';

const VisualizationCanvas = dynamic(() => import('./visualization-canvas'), {
  ssr: false,
});

function ChartLoading() {
  const { t } = useI18n();
  return (
    <div
      className="grid min-h-44 place-items-center text-sm text-muted"
      role="status"
    >
      {t('common.loading')}
    </div>
  );
}

const BaziChart = dynamic(() => import('../charts/bazi-chart'), {
  ssr: false,
  loading: ChartLoading,
});
const ZiWeiChart = dynamic(() => import('../charts/ziwei-chart'), {
  ssr: false,
  loading: ChartLoading,
});
const LiuyaoChart = dynamic(() => import('../charts/liuyao-chart'), {
  ssr: false,
  loading: ChartLoading,
});
const QimenChart = dynamic(() => import('../charts/qimen-chart'), {
  ssr: false,
  loading: ChartLoading,
});
const LiurenChart = dynamic(() => import('../charts/liuren-chart'), {
  ssr: false,
  loading: ChartLoading,
});
const MeihuaChart = dynamic(() => import('../charts/meihua-chart'), {
  ssr: false,
  loading: ChartLoading,
});
const JingzhanChart = dynamic(() => import('../charts/jingzhan-chart'), {
  ssr: false,
  loading: ChartLoading,
});

interface ArtifactRendererProps {
  entries: SkillContextEntry[];
  initialOpenLine?: number;
  fitViewportHeight?: boolean;
}

const CHART_PRESENTATION: Partial<
  Record<
    SkillContextEntry['skill'],
    {
      shellClassName: string;
      layoutAspectRatio?: number;
      minContentWidth?: number;
    }
  >
> = {
  'qimen-paipan': {
    shellClassName: 'max-w-[48rem]',
    minContentWidth: 320,
  },
  'ziwei-paipan': {
    shellClassName: 'max-w-[44rem]',
    layoutAspectRatio: 2 / 3,
    minContentWidth: 320,
  },
  'jingzhan-paipan': { shellClassName: 'max-w-[36rem]' },
  'meihua-paipan': { shellClassName: 'max-w-[50rem]' },
  'liuren-paipan': { shellClassName: 'max-w-[44rem]' },
  'iching-paipan': { shellClassName: 'max-w-[52rem]' },
  'bazi-paipan': { shellClassName: 'max-w-[55rem]' },
};

function resolveChart(entry: SkillContextEntry, initialOpenLine?: number) {
  if (entry.artifactType === 'visualization') {
    const artifact = parseVisualizationArtifact(entry.artifactData);
    return artifact ? <VisualizationCanvas artifact={artifact} /> : null;
  }
  const data = entry.artifactData as never;
  switch (entry.skill) {
    case 'bazi-paipan':
      return <BaziChart data={data} />;
    case 'ziwei-paipan':
      return <ZiWeiChart data={data} />;
    case 'iching-paipan':
      return <LiuyaoChart data={data} initialOpenLine={initialOpenLine} />;
    case 'jingzhan-paipan':
      return <JingzhanChart data={data} />;
    case 'meihua-paipan':
      return <MeihuaChart data={data} />;
    case 'qimen-paipan':
      return <QimenChart data={data} />;
    case 'liuren-paipan':
      return <LiurenChart data={data} />;
    default:
      return null;
  }
}

function ArtifactChartMount({
  host,
  active = true,
}: {
  host: HTMLDivElement | null;
  active?: boolean;
}) {
  const slotRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const slot = slotRef.current;
    if (!slot || !host || !active) return;
    slot.appendChild(host);
    return () => {
      if (host.parentNode === slot) slot.removeChild(host);
    };
  }, [active, host]);
  return <div ref={slotRef} className="w-full min-w-0" />;
}

function ArtifactBlock({
  entry,
  fitViewportHeight,
  initialOpenLine,
}: {
  entry: SkillContextEntry;
  fitViewportHeight: boolean;
  initialOpenLine?: number;
}) {
  const { t } = useI18n();
  const { toast } = useToast();
  const [expanded, setExpanded] = useState(false);
  const [chartHost, setChartHost] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    setChartHost(document.createElement('div'));
  }, []);
  const chart = useMemo(
    () => resolveChart(entry, initialOpenLine),
    [entry, initialOpenLine],
  );
  if (!chart || entry.artifactData == null) return null;

  const visualization =
    entry.artifactType === 'visualization'
      ? parseVisualizationArtifact(entry.artifactData)
      : null;
  const title = visualization?.title ?? entry.artifactTitle ?? entry.skill;
  const { shellClassName, layoutAspectRatio, minContentWidth } =
    CHART_PRESENTATION[entry.skill] ?? { shellClassName: 'max-w-[55rem]' };
  const readAtWidth =
    entry.skill === 'bazi-paipan' || entry.skill === 'qimen-paipan';

  const exportText =
    visualization?.summary ??
    (typeof entry.output === 'string' ? entry.output.trim() : '');
  const handleCopyBoardText = async () => {
    if (!exportText) {
      toast('error', t('artifact.copyEmpty'));
      return;
    }
    try {
      await navigator.clipboard.writeText(exportText);
      toast('success', t('artifact.copied'));
    } catch {
      toast('error', t('artifact.copyFailed'));
    }
  };

  return (
    <div
      className={
        entry.artifactType === 'visualization'
          ? 'my-4 rounded-xl border border-hairline bg-surface-soft/40 px-3 py-3 sm:px-4'
          : 'mt-1'
      }
    >
      {entry.artifactType === 'visualization' && (
        <div className="mb-3">
          <p className="text-sm font-medium text-ink">{title}</p>
          <p className="mt-1 whitespace-pre-wrap text-[13px] leading-6 text-muted">
            {exportText}
          </p>
        </div>
      )}
      <ChartErrorBoundary fallbackTitle={`${title} 渲染失败`}>
        <div className={cn('w-full min-w-0 mx-auto', shellClassName)}>
          {visualization ? (
            <ArtifactChartMount host={chartHost} active={!expanded} />
          ) : entry.skill === 'iching-paipan' ||
            entry.skill === 'meihua-paipan' ? (
            <div className="@container/artifact">
              <ArtifactChartMount host={chartHost} active={!expanded} />
            </div>
          ) : (
            <ResponsiveArtifactFrame
              fitViewportHeight={fitViewportHeight}
              allowVerticalScroll={readAtWidth}
              minContentWidth={minContentWidth}
              layoutAspectRatio={layoutAspectRatio}
            >
              <ArtifactChartMount host={chartHost} active={!expanded} />
            </ResponsiveArtifactFrame>
          )}
        </div>
      </ChartErrorBoundary>
      <div
        className={cn('mx-auto mt-1.5 flex justify-end gap-1', shellClassName)}
      >
        <Button
          variant="ghost"
          size="sm"
          icon={<Maximize2 size={14} />}
          onClick={() => setExpanded(true)}
        >
          {t('artifact.expand')}
        </Button>
        {exportText ? (
          <Button
            variant="ghost"
            size="sm"
            icon={<Copy size={14} />}
            onClick={() => void handleCopyBoardText()}
          >
            {t(
              entry.artifactType === 'visualization'
                ? 'visualization.copyDescription'
                : 'artifact.copyText',
            )}
          </Button>
        ) : null}
      </div>
      {chartHost &&
        createPortal(
          <ChartErrorBoundary fallbackTitle={`${title} 渲染失败`}>
            {chart}
          </ChartErrorBoundary>,
          chartHost,
        )}
      {expanded && (
        <ArtifactViewer
          title={title}
          visualization={entry.artifactType === 'visualization'}
          chartClassName={shellClassName}
          readAtWidth={readAtWidth}
          layoutAspectRatio={layoutAspectRatio}
          minContentWidth={minContentWidth}
          onClose={() => setExpanded(false)}
        >
          <ArtifactChartMount host={chartHost} />
        </ArtifactViewer>
      )}
    </div>
  );
}

export function ArtifactRenderer({
  entries,
  fitViewportHeight = false,
  initialOpenLine,
}: ArtifactRendererProps) {
  if (!entries || entries.length === 0) return null;
  return (
    <>
      {entries.map((entry, i) => (
        <ArtifactBlock
          key={`${entry.skill}-${i}`}
          entry={entry}
          fitViewportHeight={fitViewportHeight}
          initialOpenLine={initialOpenLine}
        />
      ))}
    </>
  );
}
