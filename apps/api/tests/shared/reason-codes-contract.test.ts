import { describe, expect, it } from 'vitest';

import { PUBLIC_REASON_CODES as CONTRACT_CODES } from '@fateclaw/contracts';
import { mapContainerErrorToPublicError } from '../../../agent-runtime/src/public-error.js';
import { mapInternalErrorToPublicError } from '#shared/public-error';

describe('reasonCode 跨包契约', () => {
  it('两侧映射器对共同的错误特征产出相同的 reasonCode', () => {
    const sharedCases: Array<{ error: string; expected: string }> = [
      { error: 'request timed out after 480s', expected: 'agent_timeout' },
      { error: '429 rate limit exceeded', expected: 'rate_limited' },
      {
        error: '消息内容过长，超出 context 上限',
        expected: 'context_too_long',
      },
      { error: '还缺少这些信息：出生时间', expected: 'missing_input' },
      {
        error: '协议错误：unexpected tool payload',
        expected: 'protocol_error',
      },
      { error: '莫名其妙的未知失败', expected: 'internal_error' },
    ];

    for (const { error, expected } of sharedCases) {
      expect(
        mapInternalErrorToPublicError(error).publicReasonCode,
        `api 侧: ${error}`,
      ).toBe(expected);
      expect(
        mapContainerErrorToPublicError(error).publicReasonCode,
        `agent 侧: ${error}`,
      ).toBe(expected);
    }
  });

  it('两侧映射器产出的 reasonCode 都在 contracts 清单内', () => {
    const contractSet = new Set<string>(CONTRACT_CODES);
    const probes = [
      'timeout',
      'rate limit',
      'context too long',
      '还缺少这些信息：性别',
      '缺少必要输入',
      '协议错误',
      '路由失败',
      'anything else entirely',
      '',
    ];
    for (const probe of probes) {
      expect(
        contractSet.has(mapInternalErrorToPublicError(probe).publicReasonCode),
      ).toBe(true);
      if (probe) {
        expect(
          contractSet.has(
            mapContainerErrorToPublicError(probe).publicReasonCode,
          ),
        ).toBe(true);
      }
    }
    expect(
      mapContainerErrorToPublicError('401 unauthorized', {
        llmRuntime: {
          source: 'custom',
          billingMode: 'none',
          modelConfigId: 'm1',
          piApi: 'openai-completions',
          model: 'gpt-x',
          apiKey: 'sk-test-1234567890',
          authMode: 'openai_api_key',
          providerKey: 'custom-1',
        },
      }).publicReasonCode,
    ).toBe('custom_model_error');
  });
});
