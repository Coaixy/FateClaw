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
      '绘制并保存正文中的图解。用 mermaid 画流程和关系，用 svg 画自定义示意图，用 vega-lite 画有数据依据的统计图。只在图形能帮助理解时使用。成功后把返回的 reference 原样放在正文对应位置。',
    promptSnippet:
      'Use render_visualization for explanatory figures and place its returned reference in the answer.',
    promptGuidelines: [
      '当图解能明显帮助理解关系、结构、流程或对比时，使用 render_visualization。用户只要起盘、查询盘面事实、简短或纯文字答复时不配图。不要重画已有的盘面卡。每张图聚焦一个问题，summary 说明数据来源或示意性质，不编造数值或概率。',
      '绘图时只把图形源码放在工具的 spec 字段。成功后在说明与结论之间独立一段原样插入返回的 reference。不要在回答中直接输出 Mermaid、SVG 或 Vega-Lite 源码或自造引用。语法错误可简化后重新调用，仍不能绘制时直接用文字说明关键关系。',
      'Mermaid 使用 flowchart、sequenceDiagram、stateDiagram-v2、mindmap 或 timeline。中文标签加双引号，文字简短，减少横向并排节点。不要包含 HTML、链接、初始化指令或自定义样式。',
      'SVG 使用完整的 <svg viewBox="0 0 480 420">...</svg>，高度随内容调整。用基础形状、path、text、tspan、g、defs 和 marker，引用仅限本图 url(#id)。闭合标签并转义 XML，禁用 style、class、脚本、事件、HTML、外链、图片、use 和动画。最多 500 个元素、16 层、64000 字节。画布宽 100–1600，高 100–2400。手机建议宽 480，字号 24–28，用 var(--color-ink)、var(--color-muted)、var(--color-primary) 和 var(--color-hairline) 适配主题。',
      'Vega-Lite 只用内联 data.values、mark 和 encoding，最多 1000 行、12 层 layer。筛选和计算仅使用字段、参数、算术与比较，避免函数、外部链接、图像、脚本和多视图拼接。',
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
