import { defineTool } from './define-tool.js';
import { createHash } from 'crypto';

import {
  type AgentToolResult,
  type ToolDefinition as PiToolDefinition,
} from '@earendil-works/pi-coding-agent';
import { Type, type Static } from 'typebox';

import type { MemoryRequestScope } from '@fateclaw/contracts/memory';
import type { SoulStore } from '#agent/deps';
import {
  completePiToolExecution,
  type PiToolRuntimeOptions,
} from './tool-execution.js';

const MAX_SOUL_CONTENT_CHARS = 50_000;

const readSoulParamsSchema = Type.Object({});

const editSoulParamsSchema = Type.Object({
  baseHash: Type.String({
    description: 'read_soul 返回的 sha256，用于识别并发修改。',
  }),
  newContent: Type.String({
    description: '修改后的个人设定全文。',
  }),
  reason: Type.String({
    description: '用户本轮希望如何调整个人设定。',
  }),
});

type ReadSoulParams = Static<typeof readSoulParamsSchema>;
type EditSoulParams = Static<typeof editSoulParamsSchema>;

interface PiSoulReadDetails {
  output: string;
  isError: boolean;
  content: string;
  charCount: number;
  sha256: string;
  maxContentChars: number;
}

interface PiSoulEditDetails {
  output: string;
  isError: boolean;
  reason?: string;
  previousHash?: string;
  newHash?: string;
  charCount?: number;
  error?: string;
}

export interface CreatePiSoulToolOptions extends PiToolRuntimeOptions {
  accountId: string;
  soulStore: SoulStore;
  soulEditEnabled?: boolean;
}

export function soulToolsAvailable(input: {
  memoryScope?: MemoryRequestScope;
}): boolean {
  return !input.memoryScope || input.memoryScope.ownerAudience === true;
}

function hashSoul(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

function buildOutput<T extends Record<string, unknown>>(details: T): string {
  return JSON.stringify(details, null, 2);
}

function normalizeReadParams(): ReadSoulParams {
  return {};
}

function readString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function normalizeEditParams(args: unknown): EditSoulParams {
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    return {
      baseHash: '',
      newContent: '',
      reason: '',
    };
  }
  const raw = args as Record<string, unknown>;
  return {
    baseHash: readString(raw.baseHash).trim(),
    newContent: readString(raw.newContent),
    reason: readString(raw.reason).trim(),
  };
}

export function createPiSoulReadTool(
  options: CreatePiSoulToolOptions,
): PiToolDefinition {
  const soulEditEnabled = options.soulEditEnabled ?? true;
  return defineTool({
    name: 'read_soul',
    label: 'read_soul',
    description: soulEditEnabled
      ? '读取用户在个人设定中写下的称呼、语言和表达偏好，并返回编辑时所需的 sha256。'
      : '读取用户的个人设定全文，包括希望使用的称呼、语言和表达偏好。本轮只读。',
    promptSnippet: 'Read personal communication preferences.',
    promptGuidelines: [
      '个人设定可以帮助你理解用户希望怎样交流。当前消息也可能提出仅限这一次的要求。',
      '通常已有个人设定预览。预览截断或用户想核对原文时，可以在这里读全文。它与跨对话的事件记忆分开存放。',
    ],
    parameters: readSoulParamsSchema,
    executionMode: 'sequential',
    prepareArguments: normalizeReadParams,
    async execute(
      toolCallId,
      params,
      signal,
    ): Promise<AgentToolResult<PiSoulReadDetails>> {
      const startedAt = Date.now();
      signal?.throwIfAborted();
      const content = await options.soulStore.read(options.accountId);
      signal?.throwIfAborted();
      const details: PiSoulReadDetails = {
        output: '',
        isError: false,
        content,
        charCount: content.length,
        sha256: hashSoul(content),
        maxContentChars: MAX_SOUL_CONTENT_CHARS,
      };
      details.output = buildOutput({
        isError: details.isError,
        content: details.content,
        charCount: details.charCount,
        sha256: details.sha256,
        maxContentChars: details.maxContentChars,
      });

      return completePiToolExecution({
        options,
        toolCallId,
        toolName: 'read_soul',
        params: params as Record<string, unknown>,
        output: details.output,
        details,
        isError: false,
        traceType: 'pi_soul_read_completed',
        startedAt,
        traceFields: {
          charCount: content.length,
        },
      });
    },
  });
}

export function createPiSoulEditTool(
  options: CreatePiSoulToolOptions,
): PiToolDefinition {
  return defineTool({
    name: 'edit_soul',
    label: 'edit_soul',
    description:
      '按用户本轮明确提出的长期偏好变更，更新个人设定。新设定会在后续对话中生效。',
    promptSnippet:
      'Update explicitly requested long-term communication preferences.',
    promptGuidelines: [
      'read_soul 返回的 sha256 对应 baseHash。newContent 是保留其他设定后的完整新文本，reason 记录这次调整的缘由。发生版本冲突时可重新读取。',
      '这项操作会覆盖个人设定全文。临时要求、事件记录和验证码、密钥、支付信息等敏感内容不属于表达偏好。',
    ],
    parameters: editSoulParamsSchema,
    executionMode: 'sequential',
    prepareArguments: normalizeEditParams,
    async execute(
      toolCallId,
      params,
      signal,
    ): Promise<AgentToolResult<PiSoulEditDetails>> {
      const startedAt = Date.now();
      signal?.throwIfAborted();
      const currentContent = await options.soulStore.read(options.accountId);
      signal?.throwIfAborted();
      const currentHash = hashSoul(currentContent);
      const normalizedNewContent = params.newContent.trimEnd();

      let details: PiSoulEditDetails;
      if (!params.baseHash) {
        details = {
          output: '',
          isError: true,
          reason: params.reason,
          previousHash: currentHash,
          error: '拒绝编辑 Soul：缺少 baseHash。请先调用 read_soul。',
        };
      } else if (params.baseHash !== currentHash) {
        details = {
          output: '',
          isError: true,
          reason: params.reason,
          previousHash: currentHash,
          error:
            '拒绝编辑 Soul：baseHash 与当前 Soul 不一致。请重新调用 read_soul 后再编辑。',
        };
      } else if (normalizedNewContent.length > MAX_SOUL_CONTENT_CHARS) {
        details = {
          output: '',
          isError: true,
          reason: params.reason,
          previousHash: currentHash,
          charCount: normalizedNewContent.length,
          error: `拒绝编辑 Soul：内容长度 ${normalizedNewContent.length} 超过上限 ${MAX_SOUL_CONTENT_CHARS}。`,
        };
      } else {
        signal?.throwIfAborted();
        const updated = await options.soulStore.update(
          options.accountId,
          normalizedNewContent,
          params.baseHash,
        );
        details = updated
          ? {
              output: '',
              isError: false,
              reason: params.reason,
              previousHash: currentHash,
              newHash: hashSoul(normalizedNewContent),
              charCount: normalizedNewContent.length,
            }
          : {
              output: '',
              isError: true,
              reason: params.reason,
              previousHash: currentHash,
              error:
                'Soul changed before it could be saved. Call read_soul again before editing.',
            };
      }

      details.output = buildOutput({
        isError: details.isError,
        reason: details.reason,
        previousHash: details.previousHash,
        newHash: details.newHash,
        charCount: details.charCount,
        error: details.error,
        note: details.isError
          ? undefined
          : 'Soul 已更新；新的 Soul 会从下一次 Pi Runtime 请求开始重新注入 system prompt。',
      });

      return completePiToolExecution({
        options,
        toolCallId,
        toolName: 'edit_soul',
        params: params as Record<string, unknown>,
        output: details.output,
        details,
        isError: details.isError,
        traceType: 'pi_soul_edit_completed',
        startedAt,
        traceFields: {
          charCount: details.charCount,
          hasError: details.isError,
        },
      });
    },
  });
}
