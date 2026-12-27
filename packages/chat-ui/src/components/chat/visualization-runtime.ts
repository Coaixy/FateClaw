import {
  parseSvgDiagram,
  SVG_NAMESPACE,
  type SvgDiagramNode,
  type VisualizationInput,
} from '@fateclaw/contracts/visualization';
import type { TopLevelSpec } from 'vega-lite';

let mermaidQueue: Promise<unknown> = Promise.resolve();
let renderSequence = 0;

export async function mountVisualization(
  host: HTMLElement,
  artifact: VisualizationInput,
  onError: () => void,
): Promise<() => void> {
  const style = getComputedStyle(host);
  const ink = style.getPropertyValue('--color-ink').trim() || '#141413';
  const muted = style.getPropertyValue('--color-muted').trim() || '#6c6a64';
  const border = style.getPropertyValue('--color-hairline').trim() || '#e6dfd8';
  const surface =
    style.getPropertyValue('--color-surface-soft').trim() || '#f5f0e8';
  const primary = style.getPropertyValue('--color-primary').trim() || '#cc785c';
  const font =
    style.getPropertyValue('--font-sans').trim() || 'system-ui, sans-serif';
  if (artifact.type === 'svg') {
    const parsed = parseSvgDiagram(artifact.spec);
    if (!parsed.ok) throw new Error(parsed.error);
    // Each mount owns its definition IDs, including when the same figure appears twice.
    const prefix = `fateclaw-svg-${++renderSequence}-`;
    const createNode = (node: SvgDiagramNode): SVGElement => {
      const element = host.ownerDocument.createElementNS(
        SVG_NAMESPACE,
        node.tag,
      );
      for (const [name, value] of Object.entries(node.attributes)) {
        element.setAttribute(
          name,
          name === 'id'
            ? prefix + value
            : value.replace(
                /^url\(#([a-zA-Z][\w-]{0,63})\)$/,
                `url(#${prefix}$1)`,
              ),
        );
      }
      for (const child of node.children)
        element.append(
          typeof child === 'string'
            ? host.ownerDocument.createTextNode(child)
            : createNode(child),
        );
      return element;
    };
    const root = createNode(parsed.root);
    root.setAttribute('width', '100%');
    root.removeAttribute('height');
    root.setAttribute('role', 'img');
    root.setAttribute('aria-label', `${artifact.title}。${artifact.summary}`);
    root.style.display = 'block';
    root.style.height = 'auto';
    root.style.maxWidth = `${Number(parsed.root.attributes.viewBox.trim().split(/[\s,]+/)[2])}px`;
    root.style.marginInline = 'auto';
    root.style.overflow = 'hidden';
    root.style.fontFamily = font;
    root.style.fontSize = '20px';
    root.style.color = ink;
    root.setAttribute('fill', root.getAttribute('fill') ?? 'currentColor');
    host.replaceChildren(root);
    return () => host.replaceChildren();
  }
  if (artifact.type === 'mermaid') {
    const render = async () => {
      const { default: mermaid } = await import('mermaid');
      // Portals can mount before a dialog has a measurable width.
      const width =
        host.clientWidth || host.ownerDocument.documentElement.clientWidth;
      const narrow = width > 0 && width < 540;
      mermaid.initialize({
        ...(narrow
          ? {
              flowchart: {
                wrappingWidth: 114,
                nodeSpacing: 28,
                rankSpacing: 28,
                padding: 8,
              },
            }
          : {}),
        startOnLoad: false,
        securityLevel: 'strict',
        htmlLabels: false,
        maxTextSize: 16_000,
        maxEdges: 200,
        suppressErrorRendering: true,
        secure: [
          'secure',
          'securityLevel',
          'startOnLoad',
          'maxTextSize',
          'maxEdges',
          'htmlLabels',
          'themeCSS',
        ],
        theme: 'base',
        fontFamily: font,
        themeVariables: {
          primaryColor: surface,
          primaryTextColor: ink,
          primaryBorderColor: primary,
          lineColor: muted,
          secondaryColor: surface,
          tertiaryColor: surface,
          background: surface,
          mainBkg: surface,
          textColor: ink,
          nodeTextColor: ink,
        },
      });
      const draw = async (spec: string) => {
        const { svg } = await mermaid.render(
          `fateclaw-visual-${++renderSequence}`,
          spec,
        );
        const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
        const root = doc.querySelector('svg');
        if (
          !root ||
          root.parentNode !== doc ||
          doc.querySelector('parsererror')
        )
          throw new Error('Invalid diagram output');
        return root;
      };
      let root = await draw(artifact.spec);
      // A wide fan of nodes can shrink a 16px label to 5px on a phone.
      // Only change the layout directive of a plain flowchart. Never edit its
      // edges, labels, stored document or the copyable Markdown source.
      const native = root.viewBox?.baseVal;
      if (narrow && native && native.width > width * 1.5) {
        const end = artifact.spec.indexOf('\n');
        const header = artifact.spec.slice(0, end).trim();
        if (
          end > 0 &&
          ['flowchart TD', 'flowchart TB', 'graph TD', 'graph TB'].includes(
            header,
          )
        ) {
          const alternate = await draw(
            header.slice(0, -2) + 'LR' + artifact.spec.slice(end),
          ).catch(() => null);
          const box = alternate?.viewBox?.baseVal;
          if (
            alternate &&
            box &&
            box.width > 0 &&
            box.width < native.width &&
            box.height < box.width * 3
          )
            root = alternate;
        }
      }
      root.setAttribute('width', '100%');
      root.removeAttribute('height');
      root.style.maxWidth = '100%';
      root.style.height = 'auto';
      host.replaceChildren(host.ownerDocument.importNode(root, true));
    };
    // Mermaid configuration is global; serialize initialization with the matching render.
    const task = mermaidQueue.then(render, render);
    mermaidQueue = task.catch(() => {});
    await task;
    return () => host.replaceChildren();
  }

  const [vega, vegaLite, { expressionInterpreter }] = await Promise.all([
    import('vega'),
    import('vega-lite'),
    import('vega-interpreter'),
  ]);
  const loader = vega.loader();
  loader.load = async () => {
    throw new Error('External visualization resources are disabled');
  };
  loader.sanitize = async () => {
    throw new Error('Visualization links are disabled');
  };
  const logger = vega.logger(vega.None);
  const spec = vegaLite.compile(
    {
      ...artifact.spec,
      width: 'container',
      height: artifact.spec.height ?? 280,
      autosize: { type: 'fit', contains: 'padding', resize: true },
      config: {
        background: 'transparent',
        font,
        axis: {
          labelColor: muted,
          titleColor: ink,
          domainColor: border,
          tickColor: border,
          gridColor: border,
          labelFontSize: 12,
          titleFontSize: 13,
        },
        legend: { labelColor: muted, titleColor: ink, labelFontSize: 12 },
        title: { color: ink },
        range: {
          category: [
            primary,
            '#5db8a6',
            '#c8983a',
            '#5a9fc0',
            '#8b6b45',
            '#4f8f66',
          ],
        },
        mark: { color: primary },
        view: { stroke: null },
      },
    } as unknown as TopLevelSpec,
    { logger },
  ).spec;
  const view = new vega.View(vega.parse(spec, undefined, { ast: true }), {
    expr: expressionInterpreter,
    renderer: 'svg',
    container: host,
    hover: true,
    loader,
    logger,
  });
  try {
    await view.runAsync();
    let previousWidth = host.clientWidth;
    const observer = new ResizeObserver(() => {
      if (host.clientWidth === previousWidth || host.clientWidth < 1) return;
      previousWidth = host.clientWidth;
      void view.resize().runAsync().catch(onError);
    });
    observer.observe(host);
    return () => {
      observer.disconnect();
      view.finalize();
      host.replaceChildren();
    };
  } catch (error) {
    view.finalize();
    throw error;
  }
}
