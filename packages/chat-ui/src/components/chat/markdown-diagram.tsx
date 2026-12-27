'use client';

import dynamic from 'next/dynamic';
import { useMemo, useState, type ReactNode } from 'react';
import { Maximize2 } from 'lucide-react';
import { parseVisualizationInput } from '@fateclaw/contracts/visualization';
import { useI18n } from '../../lib/i18n';
import { ArtifactViewer } from './artifact-viewer';
import { VisualizationPlaceholder } from './visualization-context';

const VisualizationCanvas = dynamic(() => import('./visualization-canvas'), {
  ssr: false,
  loading: () => <VisualizationPlaceholder loading />,
});

/** A Markdown diagram is a local preview, never a saved tool result.
 * Use the same limits as the drawing tool and retain the original example. */
export function MarkdownDiagram({
  source,
  children,
}: {
  source: string;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const title = t('visualization.diagram');
  const preview = useMemo(
    () =>
      parseVisualizationInput({
        type: 'mermaid',
        title,
        summary: t('visualization.preview'),
        // Older responses used line-break tags inside node labels. Render them
        // as plain separators. No other markup is admitted by the validator.
        spec: source
          .replaceAll('<br/>', ' · ')
          .replaceAll('<br />', ' · ')
          .replaceAll('<br>', ' · '),
      }),
    [source, title, t],
  );
  return (
    <figure className="my-4 min-w-0 rounded-xl border border-hairline bg-surface-soft/40 p-3">
      {preview.ok ? (
        <>
          <VisualizationCanvas artifact={preview.value} />
          <button
            type="button"
            className="mt-2 float-right inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink"
            onClick={() => setExpanded(true)}
          >
            <Maximize2 size={14} aria-hidden="true" />
            {t('artifact.expand')}
          </button>
          {expanded && (
            <ArtifactViewer
              title={title}
              visualization
              chartClassName="max-w-[55rem]"
              onClose={() => setExpanded(false)}
            >
              <VisualizationCanvas artifact={preview.value} />
            </ArtifactViewer>
          )}
        </>
      ) : (
        <VisualizationPlaceholder loading={false} />
      )}
      <details className="mt-2 text-sm text-muted">
        <summary className="w-fit cursor-pointer hover:text-ink">
          {t('visualization.source')}
        </summary>
        {children}
      </details>
    </figure>
  );
}
