import { defineTool } from './define-tool.js';
import { type ToolDefinition } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import type { VisualizationCaller } from '@fateclaw/contracts/agent/visualization';
import {
  parseVisualizationInput,
  visualizationReference,
} from '@fateclaw/contracts/visualization';

import {
  makeToolResponder,
  type PiToolRuntimeOptions,
} from './tool-execution.js';
import { toJsonOutput } from './param-utils.js';

export function createPiVisualizationTool(
  options: PiToolRuntimeOptions & { visualization: VisualizationCaller },
): ToolDefinition {
  return defineTool({
    name: 'render_visualization',
    label: 'render_visualization',
    description:
      '绘制并保存正文中的图解。mermaid 能画流程和关系，svg 能画自定义示意图，vega-lite 能画有数据依据的统计图。',
    promptSnippet:
      'Use render_visualization for explanatory figures and place its returned reference in the answer.',
    promptGuidelines: [
      '图解可以补充文字难以表达的关系、位置、过程和对照。已有盘面卡能展示原盘，图形还可单独呈现与问题有关的局部关系。summary 让用户即使没看到图也能理解图意和资料来源。',
      'spec 承载图形源码。成功时工具会返回 reference，正文独立一段原样插入返回的 reference 即可显示图形。直接输出源码只会显示文本。失败时仍可以用文字说明。',
      'Mermaid 适合关系和流程，支持 flowchart、sequenceDiagram、stateDiagram-v2、mindmap 和 timeline。使用带双引号的中文短标签、纵向布局和默认样式，渲染器不接受 HTML、链接或初始化指令。',
      'SVG 适合自定义空间示意，spec 是完整的 <svg viewBox="0 0 480 420">...</svg>。可用基础形状、path、text、tspan、g、defs 和 marker，支持图内 url(#id) 引用。标签需闭合，文本用 XML 转义。支持 500 个元素、16 层、64000 字节以内的静态图，宽 100–1600、高 100–2400。手机画布推荐宽 480、字号 24–28，主题色可用 var(--color-ink)、var(--color-muted)、var(--color-primary) 和 var(--color-hairline)。',
      'Vega-Lite 适合有实际数据的比较或趋势。支持内联 data.values、mark、encoding、最多 1000 行和 12 层 layer，筛选和计算可用字段、参数、算术与比较。示意性判断没有可据以绘制精确概率的数值。',
    ],
    parameters: Type.Object({
      type: Type.Union([
        Type.Literal('svg'),
        Type.Literal('mermaid'),
        Type.Literal('vega-lite'),
      ]),
      title: Type.String({
        minLength: 1,
        maxLength: 120,
        description: '图形标题。',
      }),
      summary: Type.String({
        minLength: 1,
        maxLength: 1200,
        description: '可独立阅读的说明，交代数据来源或示意性质。',
      }),
      spec: Type.Union(
        [
          Type.String({ maxLength: 64_000 }),
          Type.Record(Type.String(), Type.Unknown()),
        ],
        { description: 'SVG 或 Mermaid 源码字符串，或 Vega-Lite JSON 对象。' },
      ),
    }),
    executionMode: 'sequential',
    async execute(toolCallId, params, signal) {
      const respond = makeToolResponder({
        options,
        toolCallId,
        toolName: 'render_visualization',
        params,
        traceType: 'pi_visualization_completed',
        startedAt: Date.now(),
      });
      const finish = (fields: Record<string, unknown> & { isError: boolean }) =>
        respond({ ...fields, output: toJsonOutput(fields) });
      const parsed = parseVisualizationInput(params);
      if (!parsed.ok)
        return finish({
          isError: true,
          code: 'VISUALIZATION.INVALID_SPEC',
          error: parsed.error,
        });
      try {
        const result = await options.visualization(
          { ...parsed.value, toolCallId },
          signal,
        );
        if (!result.ok)
          return finish({
            isError: true,
            code: result.code,
            error: result.error,
          });
        return finish({
          isError: false,
          saved: true,
          id: result.artifact.id,
          title: result.artifact.title,
          summary: result.artifact.summary,
          reference: visualizationReference(result.artifact.id),
        });
      } catch {
        return finish({
          isError: true,
          code: 'VISUALIZATION.UNAVAILABLE',
          error: '图形服务暂时不可用，请用文字继续回答',
        });
      }
    },
  });
}
