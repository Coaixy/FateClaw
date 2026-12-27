import { getDefaultAgentRuntimeDeps } from '#agent/deps';
import type { TurnHost, TurnRequest } from '@fateclaw/contracts/agent';
import { runSharedTurn } from '#agent/shared-turn';
import {
  databaseModelPoolHealth,
  routingFactor,
} from '#agent/model-pool-health';
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import { once } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Context } from '@earendil-works/pi-ai';
import type { RuntimeModelPoolNode } from '@fateclaw/contracts/model-settings';
import type { LlmRuntimeSnapshot } from '#agent/types';
import { createPiProviderRuntime } from '#agent/pi-runtime/provider';
import {
  installModelPool,
  weightedNodeOrder,
} from '#agent/pi-runtime/model-pool';
import type { ModelPoolHealthStore } from '#agent/model-pool-health';
import { createRequestScope } from '#agent/request-scope';
import { traceEvent } from '#agent/trace';

const servers: ReturnType<typeof createServer>[] = [];
afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(async (server) => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }),
  );
});
async function serve(
  handler: (request: IncomingMessage, response: ServerResponse) => void,
) {
  const server = createServer(handler);
  servers.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('Missing test server');
  return `http://127.0.0.1:${address.port}/v1`;
}
function sse(response: ServerResponse, payload: unknown) {
  response.write(`data: ${JSON.stringify(payload)}\n\n`);
}
function reply(response: ServerResponse, text = 'Backup answer') {
  response.writeHead(200, { 'content-type': 'text/event-stream' });
  sse(response, {
    choices: [
      {
        index: 0,
        delta: { role: 'assistant', content: text },
        finish_reason: null,
      },
    ],
  });
  sse(response, {
    choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
    usage: { prompt_tokens: 11, completion_tokens: 3, total_tokens: 14 },
  });
  response.end('data: [DONE]\n\n');
}
function structuredCall(
  res: ServerResponse,
  api: 'openai-completions' | 'anthropic-messages',
  name: string,
  args: object,
) {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  if (api === 'openai-completions') {
    sse(res, {
      choices: [
        {
          index: 0,
          delta: {
            role: 'assistant',
            tool_calls: [
              {
                index: 0,
                id: 'real_action',
                type: 'function',
                function: { name, arguments: JSON.stringify(args) },
              },
            ],
          },
          finish_reason: null,
        },
      ],
    });
    sse(res, {
      choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
      usage: { prompt_tokens: 11, completion_tokens: 3, total_tokens: 14 },
    });
    res.end('data: [DONE]\n\n');
    return;
  }
  const send = (type: string, body: object) =>
    res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...body })}\n\n`);
  send('message_start', {
    message: {
      id: 'msg_tool',
      type: 'message',
      role: 'assistant',
      model: 'test',
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: 11, output_tokens: 0 },
    },
  });
  send('content_block_start', {
    index: 0,
    content_block: { type: 'tool_use', id: 'real_action', name, input: {} },
  });
  send('content_block_delta', {
    index: 0,
    delta: { type: 'input_json_delta', partial_json: JSON.stringify(args) },
  });
  send('content_block_stop', { index: 0 });
  send('message_delta', {
    delta: { stop_reason: 'tool_use', stop_sequence: null },
    usage: { output_tokens: 3 },
  });
  send('message_stop', {});
  res.end();
}
function replyAnthropic(
  response: ServerResponse,
  model: string,
  parts = ['Anthropic backup'],
) {
  response.writeHead(200, { 'content-type': 'text/event-stream' });
  const emit = (type: string, data: object) =>
    response.write(
      `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`,
    );
  emit('message_start', {
    message: {
      id: 'msg_synthetic',
      type: 'message',
      role: 'assistant',
      model,
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: 11, output_tokens: 0 },
    },
  });
  emit('content_block_start', {
    index: 0,
    content_block: { type: 'text', text: '' },
  });
  for (const text of parts)
    emit('content_block_delta', {
      index: 0,
      delta: { type: 'text_delta', text },
    });
  emit('content_block_stop', { index: 0 });
  emit('message_delta', {
    delta: { stop_reason: 'end_turn', stop_sequence: null },
    usage: { output_tokens: 3 },
  });
  emit('message_stop', {});
  response.end();
}
function node(id: string, baseUrl: string, weight = 1): RuntimeModelPoolNode {
  return {
    modelConfigId: id,
    revision: 1,
    weight,
    piApi: 'openai-completions',
    model: `model-${id}`,
    providerKey: `provider-${id}`,
    authMode: 'openai_api_key',
    apiKey: `synthetic-key-${id}`,
    baseUrl,
  };
}
function health(
  skipped: string[] = [],
): ModelPoolHealthStore & { finish: ReturnType<typeof vi.fn> } {
  return {
    claim: vi.fn(async (node) =>
      skipped.includes(node.modelConfigId)
        ? null
        : { generation: 0, token: null },
    ),
    finish: vi.fn(async () => {}),
  };
}
async function pool(
  nodes: RuntimeModelPoolNode[],
  store = health(),
  options: Parameters<typeof installModelPool>[2] = {},
  runtimeOverrides: Partial<LlmRuntimeSnapshot> = {},
) {
  const runtime: LlmRuntimeSnapshot = {
    source: 'official',
    billingMode: 'metered',
    ...nodes[0],
    contextWindowTokens: 32_000,
    maxOutputTokens: 1000,
    poolNodes: nodes,
    ...runtimeOverrides,
  };
  const provider = await createPiProviderRuntime(runtime);
  installModelPool(provider, runtime, {
    health: store,
    random: () => 0,
    ...options,
  });
  return {
    provider,
    store,
    complete: (signal?: AbortSignal) =>
      provider.modelRuntime.completeSimple(
        provider.model,
        {
          messages: [
            { role: 'user', content: 'Synthetic question', timestamp: 1 },
          ],
        },
        { signal, apiKey: 'synthetic-representative-key' },
      ),
  };
}

describe('model pool transport', () => {
  it('fits a Chinese prompt in a smaller context while passing separate credit protection to the host', async () => {
    const base = await serve((_req, res) => reply(res));
    const small = {
      ...node('small', base),
      contextWindowTokens: 8192,
      maxOutputTokens: 2048,
    };
    const host = {
      signal: new AbortController().signal,
      beforeModel: vi.fn(),
      afterModel: vi.fn(),
      onContextOverflow: vi.fn(),
    };
    const { provider } = await pool([small], health(), {
      host: host as unknown as TurnHost,
    });
    const result = await provider.modelRuntime.completeSimple(
      provider.model,
      {
        messages: [
          { role: 'user', content: '甲乙'.repeat(1350), timestamp: 1 },
        ],
      },
      {},
    );
    expect(result.stopReason).toBe('stop');
    const budget = host.beforeModel.mock.calls[0][0];
    expect(budget.estimatedInput + budget.maxOutput).toBeLessThan(8192);
    expect(budget.reserveInput).toBeGreaterThan(8100);
    expect(host.onContextOverflow).not.toHaveBeenCalled();
  });
  it('skips a small backup before claiming it and distinguishes all-small pools', async () => {
    const small = {
      ...node('small', ''),
      contextWindowTokens: 8192,
      maxOutputTokens: 4096,
    };
    const large = { ...node('large', ''), contextWindowTokens: 128000 };
    for (const nodes of [[small, large], [small]]) {
      const store = health(['large', 'small']),
        overflow = vi.fn();
      const { provider } = await pool(nodes, store, {
        host: {
          signal: new AbortController().signal,
          onContextOverflow: overflow,
        } as unknown as TurnHost,
      });
      await provider.modelRuntime.completeSimple(
        provider.model,
        {
          messages: [
            { role: 'user', content: 'a'.repeat(40000), timestamp: 1 },
          ],
        },
        {},
      );
      expect(store.claim).toHaveBeenCalledTimes(nodes.length - 1);
      if (nodes.length === 2)
        expect(store.claim).toHaveBeenCalledWith(large, expect.any(String));
      expect(overflow).toHaveBeenCalledTimes(nodes.length === 1 ? 1 : 0);
    }
  });

  it('keeps health release separate from receipts, skips full suppliers, and waits for accounting', async () => {
    const bad = await serve((_req, res) => {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'invalid request' } }));
    });
    const store = health();
    const controller = new AbortController();
    const outcomes: Parameters<TurnHost['afterModel']>[0][] = [];
    const beforeModel: TurnHost['beforeModel'] = async (d) =>
      d.node.modelConfigId === 'busy' ? 'busy' : undefined;
    const afterModel: TurnHost['afterModel'] = async (d) => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      outcomes.push(d);
    };
    const host = {
      beforeModel,
      afterModel,
      signal: controller.signal,
    } as TurnHost;
    store.finish.mockRejectedValue(new Error('health update not available'));
    const { complete } = await pool(
      [node('busy', bad), node('bad', bad)],
      store,
      { host },
    );
    expect((await complete()).stopReason).toBe('error');
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].outcome).toBe('failure');
    expect(outcomes[0].failureCode).toBeTruthy();
    expect(store.finish.mock.calls.map((x) => x[2])).toEqual([
      'release',
      'release',
    ]);
  });
  it('marks a user abort separately even while the provider has sent no text', async () => {
    const controller = new AbortController();
    const waiting = await serve(() => controller.abort());
    const afterModel = vi.fn(async () => {});
    const { complete } = await pool([node('stop', waiting)], health(), {
      host: {
        beforeModel: async () => {},
        afterModel,
        signal: controller.signal,
      } as unknown as TurnHost,
    });
    expect((await complete(controller.signal)).stopReason).toBe('aborted');
    expect(afterModel).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: 'cancelled', known: false }),
    );
  });

  it('keeps the Go routing ID across failover and scopes it to the selected endpoint', async () => {
    const oldGo = node('old-go', 'https://opencode.ai/zen/go/v1');
    const currentGo = node(
      'current-go',
      'https://opencode.ai/inference/go/openai/v1',
    );
    const { provider } = await pool(
      [oldGo, currentGo, { ...node('openai', ''), baseUrl: undefined }],
      health(),
      { routingSessionId: 'conversation-a' },
    );
    const requests: Request[] = [];
    await provider.modelRuntime.completeSimple(
      provider.model,
      { messages: [{ role: 'user', content: 'Hello', timestamp: 1 }] },
      {
        sessionId: 'pi-session',
        transformHeaders: (headers) => ({
          'x-opencode-session': 'pi-session',
          'x-opencode-client': 'pi',
          ...headers,
          'x-synthetic-header': 'keep',
        }),
        fetch: async (input, init) => {
          const request = new Request(input, init);
          requests.push(request);
          return new Response('{}', {
            status: new URL(request.url).hostname === 'opencode.ai' ? 503 : 400,
            headers: { 'content-type': 'application/json' },
          });
        },
      },
    );

    expect(requests.map((request) => request.url)).toEqual([
      'https://opencode.ai/zen/go/v1/chat/completions',
      'https://opencode.ai/inference/go/openai/v1/chat/completions',
      'https://api.openai.com/v1/chat/completions',
    ]);
    const sessionIds = requests.map((request) =>
      request.headers.get('x-opencode-session'),
    );
    expect(sessionIds[0]).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(sessionIds[0]).not.toBe('pi-session');
    expect(sessionIds[1]).toBe(sessionIds[0]);
    expect(sessionIds[2]).toBeNull();
    expect(requests[2].headers.get('x-opencode-client')).toBeNull();
    expect(requests[2].headers.get('x-synthetic-header')).toBe('keep');
  });

  it('keeps tool continuations on their answering node and follows the backup after failover', async () => {
    const calls: string[] = [];
    let round = 1;
    const endpoint = (id: string) =>
      serve((_request, response) => {
        calls.push(id);
        if (id === 'a' && round === 3) {
          response.writeHead(503);
          response.end();
          return;
        }
        if (round === 4) return reply(response, 'Done');
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        sse(response, {
          choices: [
            {
              index: 0,
              delta: {
                role: 'assistant',
                tool_calls: [
                  {
                    index: 0,
                    id: `lookup_${round}`,
                    type: 'function',
                    function: { name: 'lookup', arguments: '{}' },
                  },
                ],
              },
              finish_reason: null,
            },
          ],
        });
        sse(response, {
          choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
        });
        response.end('data: [DONE]\n\n');
      });
    const a = node('a', await endpoint('a'));
    const b = node('b', await endpoint('b'));
    const { provider } = await pool([a, b], health(), {
      answerSessionId: 'answer',
      random: () => (round === 2 ? 0.99 : 0),
    });
    const context: Context = {
      messages: [{ role: 'user', content: 'Synthetic question', timestamp: 1 }],
      tools: [
        {
          name: 'lookup',
          description: 'Lookup',
          parameters: { type: 'object', properties: {} },
        },
      ],
    };
    for (; round <= 4; round++) {
      const result = await provider.modelRuntime.completeSimple(
        provider.model,
        context,
        { sessionId: 'answer' },
      );
      if (round === 4) {
        expect(result.content).toEqual([{ type: 'text', text: 'Done' }]);
        break;
      }
      expect(result.stopReason).toBe('toolUse');
      const call = result.content.find((block) => block.type === 'toolCall')!;
      context.messages.push(result, {
        role: 'toolResult',
        toolName: call.name,
        toolCallId: call.id,
        content: [{ type: 'text', text: 'Found' }],
        isError: false,
        timestamp: round + 1,
      });
    }
    expect(calls).toEqual(['a', 'a', 'a', 'b', 'b']);
  });

  it.each(['same', 'foreign'] as const)(
    'sends a valid DeepSeek Messages tool continuation with %s model history',
    async (origin) => {
      const calls: string[] = [];
      let body: Record<string, unknown> = {};
      const messagesUrl = await serve(async (request, response) => {
        calls.push('messages');
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        body = JSON.parse(Buffer.concat(chunks).toString());
        replyAnthropic(response, 'deepseek-flash');
      });
      const completionsUrl = await serve((_request, response) => {
        calls.push('completions');
        response.writeHead(503);
        response.end();
      });
      const backup: RuntimeModelPoolNode = {
        ...node('messages', messagesUrl),
        piApi: 'anthropic-messages',
        model: 'deepseek-flash',
        authMode: 'anthropic_api_key',
      };
      const first = node('completions', completionsUrl);
      const { provider } = await pool([backup, first]);
      const result = await provider.modelRuntime.completeSimple(
        provider.model,
        {
          tools: [
            {
              name: 'lookup',
              description: 'Lookup',
              parameters: { type: 'object', properties: {} },
            },
          ],
          messages: [
            { role: 'user', content: 'Test question', timestamp: 1 },
            {
              role: 'assistant',
              api: origin === 'same' ? backup.piApi : first.piApi,
              provider:
                origin === 'same'
                  ? provider.model.provider
                  : 'fateclaw-openai-completions-provider-completions',
              model: origin === 'same' ? backup.model : first.model,
              content: [
                {
                  type: 'thinking',
                  thinking: 'Synthetic reasoning',
                  thinkingSignature: '',
                },
                {
                  type: 'toolCall',
                  id: 'call_1',
                  name: 'lookup',
                  arguments: {},
                },
              ],
              stopReason: 'toolUse',
              timestamp: 2,
              usage: {
                input: 1,
                output: 1,
                cacheRead: 0,
                cacheWrite: 0,
                totalTokens: 2,
                cost: {
                  input: 0,
                  output: 0,
                  cacheRead: 0,
                  cacheWrite: 0,
                  total: 0,
                },
              },
            },
            {
              role: 'toolResult',
              toolCallId: 'call_1',
              toolName: 'lookup',
              content: [{ type: 'text', text: 'Found' }],
              isError: false,
              timestamp: 3,
            },
          ],
        },
        { reasoning: 'medium' },
      );
      expect(calls).toEqual(
        origin === 'same' ? ['messages'] : ['completions', 'messages'],
      );
      expect(body.thinking).toMatchObject({
        type: origin === 'same' ? 'enabled' : 'disabled',
      });
      const assistant = (
        body.messages as Array<{ role: string; content: unknown[] }>
      ).find((message) => message.role === 'assistant');
      expect(assistant?.content).toEqual([
        ...(origin === 'same'
          ? [
              {
                type: 'thinking',
                thinking: 'Synthetic reasoning',
                signature: '',
              },
            ]
          : []),
        expect.objectContaining({ type: 'tool_use', id: 'call_1' }),
      ]);
      expect(body.messages).toContainEqual(
        expect.objectContaining({
          role: 'user',
          content: expect.arrayContaining([
            expect.objectContaining({
              type: 'tool_result',
              tool_use_id: 'call_1',
            }),
          ]),
        }),
      );
      expect(result.stopReason).toBe('stop');
      expect(result.content).toEqual([
        { type: 'text', text: 'Anthropic backup' },
      ]);
    },
  );

  it('fails over a 503 to a different model using only the selected node credential and one attempt per node', async () => {
    const calls: string[] = [];
    const failed = await serve((request, response) => {
      calls.push(request.headers.authorization!);
      response.writeHead(503, { 'content-type': 'application/json' });
      response.end('{"error":{"message":"synthetic unavailable"}}');
    });
    const backup = await serve((request, response) => {
      calls.push(request.headers.authorization!);
      reply(response);
    });
    const nodes = [node('a', failed), node('b', backup)];
    const trace = vi.fn();
    const { complete, store } = await pool(nodes, health(), { trace });
    const result = await complete();
    expect(result.stopReason).toBe('stop');
    expect(result.model).toBe('model-b');
    expect(result.content).toEqual([{ type: 'text', text: 'Backup answer' }]);
    expect(result.usage).toMatchObject({
      input: 11,
      output: 3,
      totalTokens: 14,
    });
    expect(calls).toEqual(['Bearer synthetic-key-a', 'Bearer synthetic-key-b']);
    expect(store.finish.mock.calls.map((call) => call[2])).toEqual([
      'failure',
      'success',
    ]);
    expect(trace).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'model_pool_attempt_completed',
        level: 'warn',
        nodeId: 'a',
        provider: 'openai-completions',
        providerKey: 'provider-a',
        model: 'model-a',
        statusCode: 503,
        durationMs: expect.any(Number),
        error: expect.objectContaining({
          message: expect.stringContaining('synthetic unavailable'),
        }),
      }),
    );
  });

  it('ignores SSE control events without JSON data before parsing the model response', async () => {
    const endpoint = await serve((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.write('event: ping\n\n');
      response.write('event: heartbeat\ndata:\n\n');
      sse(response, {
        choices: [
          {
            index: 0,
            delta: { role: 'assistant', content: 'Parsed answer' },
            finish_reason: null,
          },
        ],
      });
      sse(response, {
        choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
        usage: { prompt_tokens: 11, completion_tokens: 3, total_tokens: 14 },
      });
      response.end('data: [DONE]\n\n');
    });
    const { complete } = await pool([node('a', endpoint)]);

    expect(await complete()).toMatchObject({
      stopReason: 'stop',
      model: 'model-a',
      content: [{ type: 'text', text: 'Parsed answer' }],
    });
  });

  it('parses separate JSON chunks carried as multiple data lines in one SSE event', async () => {
    const endpoint = await serve((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.write(
        `data: ${JSON.stringify({
          id: 'chunk-1',
          object: 'chat.completion.chunk',
          choices: [{ index: 0, delta: {}, finish_reason: null }],
        })}\n`,
      );
      response.write(
        `data: ${JSON.stringify({
          id: 'chunk-2',
          object: 'chat.completion.chunk',
          choices: [
            {
              index: 0,
              delta: { role: 'assistant', content: 'Parsed answer' },
              finish_reason: null,
            },
          ],
        })}\n\n`,
      );
      sse(response, {
        choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
        usage: { prompt_tokens: 11, completion_tokens: 3, total_tokens: 14 },
      });
      response.end('data: [DONE]\n\n');
    });
    const { complete } = await pool([node('a', endpoint)]);

    expect(await complete()).toMatchObject({
      stopReason: 'stop',
      model: 'model-a',
      content: [{ type: 'text', text: 'Parsed answer' }],
    });
  });

  it.each(['official'] as const)(
    'logs a %s pool authentication failure with request context and redacted provider details',
    async (poolKey) => {
      const failed = await serve((_request, response) => {
        response.writeHead(401, { 'content-type': 'application/json' });
        response.end(
          JSON.stringify({
            error: {
              message:
                'invalid api key synthetic-key-a at https://synthetic.example/v1; secondary synthetic-key-b',
            },
          }),
        );
      });
      const nodes = [node('a', failed), node('b', failed)].map((entry) => ({
        ...entry,
        poolKey,
      }));
      const scope = createRequestScope();
      scope.requestId = 'synthetic-request';
      const stderr = vi
        .spyOn(process.stderr, 'write')
        .mockImplementation(() => true);
      try {
        const { complete } = await pool(
          nodes,
          health(),
          {
            trace: (event) => traceEvent(event, scope),
          },
          {
            poolKey,
          },
        );
        const result = await complete();
        expect(result.stopReason).toBe('error');
        expect(result.errorMessage).toContain('上游服务认证失败');
        expect(result).toMatchObject({
          modelFailure: { kinds: ['authentication'] },
        });
        expect(result.errorMessage).not.toContain('invalid api key');
        expect(scope.traceEvents).toContainEqual(
          expect.objectContaining({
            type: 'model_pool_attempt_completed',
            level: 'warn',
            requestId: 'synthetic-request',
            poolKey,
            nodeId: 'a',
            statusCode: 401,
            error: expect.objectContaining({
              message: expect.stringContaining('invalid api key [已脱敏]'),
            }),
          }),
        );
        expect(scope.traceEvents).toContainEqual(
          expect.objectContaining({
            type: 'model_pool_exhausted',
            level: 'error',
            reason: 'all_attempts_failed',
            attemptedNodeIds: ['a', 'b'],
            skippedNodeIds: [],
          }),
        );
        const written = stderr.mock.calls
          .map(([chunk]) => String(chunk))
          .join('');
        expect(written).toContain('[trace:warn] ');
        expect(written).toContain('[trace:error] ');
        expect(written).toContain('invalid api key');
        expect(written).not.toContain('synthetic-key-a');
        expect(written).not.toContain('synthetic-key-b');
        expect(written).not.toContain('synthetic.example');
        expect(JSON.stringify(scope.traceEvents)).not.toContain(
          'synthetic-key-',
        );
      } finally {
        stderr.mockRestore();
      }
    },
  );

  it('preserves a transport failure cause and fails over before SDK normalization hides it', async () => {
    const trace = vi.fn();
    const backup = await serve((_request, response) => reply(response));
    const { provider } = await pool(
      [node('a', 'https://synthetic.example/v1'), node('b', backup)],
      health(),
      { trace },
    );
    const result = await provider.modelRuntime.completeSimple(
      provider.model,
      { messages: [] },
      {
        apiKey: 'synthetic-representative-key',
        fetch: async (input, init) => {
          if (String(input).startsWith('https://synthetic.example/')) {
            throw new TypeError('fetch failed', {
              cause: Object.assign(new Error('connect ECONNREFUSED'), {
                code: 'ECONNREFUSED',
              }),
            });
          }
          return globalThis.fetch(input, init);
        },
      },
    );
    expect(result.stopReason).toBe('stop');
    expect(result.model).toBe('model-b');
    expect(trace).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'model_pool_attempt_completed',
        level: 'warn',
        outcome: 'local_failure',
        error: expect.objectContaining({
          name: 'TypeError',
          message: 'fetch failed',
          cause: expect.objectContaining({
            code: 'ECONNREFUSED',
            message: 'connect ECONNREFUSED',
          }),
        }),
      }),
    );
  });

  it.each(['official'] as const)(
    'preserves a shared-provider rate limit after exhausting the %s pool',
    async (poolKey) => {
      const failed = await serve((_request, response) => {
        response.writeHead(429, { 'content-type': 'application/json' });
        response.end(
          JSON.stringify({
            error: {
              code: 429,
              message: 'Provider returned error',
              metadata: {
                limit_source: 'upstream_provider_shared_pool',
                raw: 'Synthetic model is temporarily rate-limited upstream',
              },
            },
          }),
        );
      });
      const nodes = [node('a', failed), node('b', failed)].map((entry) => ({
        ...entry,
        poolKey,
      }));
      const { complete } = await pool(
        nodes,
        health(),
        {},
        {
          poolKey,
        },
      );
      const result = await complete();
      expect(result.errorMessage).toContain('共享');
      expect(result.errorMessage).toContain('限流');
      expect(result).toMatchObject({
        modelFailure: { kinds: ['shared_pool_rate_limit'] },
      });
    },
  );

  it('summarizes different failed channels instead of reporting only the last error', async () => {
    const failed = await serve((request, response) => {
      const status =
        request.headers.authorization === 'Bearer synthetic-key-a' ? 401 : 503;
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end('{"error":{"message":"Synthetic provider error"}}');
    });
    const { complete } = await pool([node('a', failed), node('b', failed)]);
    const result = await complete();
    expect(result.errorMessage).toContain('认证失败');
    expect(result.errorMessage).toContain('服务故障');
    expect(result).toMatchObject({
      modelFailure: { kinds: ['authentication', 'unavailable'] },
    });
  });

  it.each(['claim', 'health_update'] as const)(
    'reports %s error codes without logging database values',
    async (phase) => {
      const store = health();
      const databaseError = Object.assign(
        new Error('synthetic private database value'),
        { code: '08006' },
      );
      if (phase === 'claim')
        vi.mocked(store.claim).mockRejectedValueOnce(databaseError);
      else store.finish.mockRejectedValueOnce(databaseError);
      const trace = vi.fn();
      const baseUrl = await serve((_request, response) => reply(response));
      const { complete } = await pool([node('a', baseUrl)], store, { trace });
      expect((await complete()).stopReason).toBe(
        phase === 'claim' ? 'error' : 'stop',
      );
      expect(trace).toHaveBeenCalledWith(
        expect.objectContaining({
          type:
            phase === 'claim'
              ? 'model_pool_error'
              : 'model_pool_health_update_failed',
          level: phase === 'claim' ? 'error' : 'warn',
          ...(phase === 'claim' ? { phase: 'claim' } : {}),
          nodeId: 'a',
          error: expect.objectContaining({ name: 'Error', code: '08006' }),
        }),
      );
      expect(JSON.stringify(trace.mock.calls)).not.toContain(
        'synthetic private database value',
      );
    },
  );

  it('skips a cooling or revised node without contacting its endpoint', async () => {
    const contacted = vi.fn(
      (_request: IncomingMessage, response: ServerResponse) => reply(response),
    );
    const baseUrl = await serve(contacted);
    const { complete } = await pool(
      [node('cooling', baseUrl), node('ready', baseUrl)],
      health(['cooling']),
    );
    expect((await complete()).model).toBe('model-ready');
    expect(contacted).toHaveBeenCalledOnce();
  });

  it('includes reported usage from an empty failed response in the successful backup result', async () => {
    const empty = await serve((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      sse(response, {
        choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
        usage: { prompt_tokens: 7, completion_tokens: 0, total_tokens: 7 },
      });
      response.end('data: [DONE]\n\n');
    });
    const ready = await serve((_request, response) => reply(response));
    const { complete } = await pool([node('a', empty), node('b', ready)]);
    expect((await complete()).usage).toMatchObject({
      input: 18,
      output: 3,
      totalTokens: 21,
    });
  });

  it('switches between OpenAI and Anthropic protocols with the backup model and its authentication', async () => {
    const failed = await serve((_request, response) => {
      response.writeHead(502);
      response.end('synthetic unavailable');
    });
    let authentication: string | undefined;
    const backup = await serve((request, response) => {
      authentication = request.headers['x-api-key'] as string | undefined;
      replyAnthropic(response, 'model-b');
    });
    const { complete } = await pool([
      node('a', failed),
      {
        ...node('b', backup),
        piApi: 'anthropic-messages',
        authMode: 'anthropic_api_key',
      },
    ]);
    const result = await complete();
    expect(result.stopReason).toBe('stop');
    expect(result.content).toEqual([
      { type: 'text', text: 'Anthropic backup' },
    ]);
    expect(result.usage.totalTokens).toBe(14);
    expect(authentication).toBe('synthetic-key-b');
  });

  it('switches away from a provider that never sends content within the first-content deadline', async () => {
    const stalled = await serve((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.flushHeaders();
    });
    const ready = await serve((_request, response) => reply(response));
    const { complete, store } = await pool(
      [node('a', stalled), node('b', ready)],
      health(),
      { firstContentTimeoutMs: 40 },
    );
    expect((await complete()).model).toBe('model-b');
    expect(store.finish.mock.calls.map((call) => call[2])).toEqual([
      'release',
      'success',
    ]);
  });

  it('terminates a stalled stream after content instead of replaying the model call', async () => {
    const first = await serve((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      sse(response, {
        choices: [
          {
            index: 0,
            delta: { role: 'assistant', content: 'Already visible' },
            finish_reason: null,
          },
        ],
      });
    });
    const backup = vi.fn(
      (_request: IncomingMessage, response: ServerResponse) => reply(response),
    );
    const next = await serve(backup);
    const { complete, store } = await pool(
      [node('a', first), node('b', next)],
      health(),
      { idleTimeoutMs: 40 },
    );
    expect(await complete()).toMatchObject({
      stopReason: 'error',
      errorMessage: expect.stringContaining('超时'),
    });
    expect(backup).not.toHaveBeenCalled();
    expect(store.finish.mock.calls.map((call) => call[2])).toEqual(['release']);
  });

  it('does not fail over or penalize nodes when the caller cancels', async () => {
    const controller = new AbortController();
    const first = await serve((_request, response) => {
      response.writeHead(200);
      response.flushHeaders();
      controller.abort();
    });
    const backup = vi.fn(
      (_request: IncomingMessage, response: ServerResponse) => reply(response),
    );
    const next = await serve(backup);
    const { complete, store } = await pool([node('a', first), node('b', next)]);
    expect((await complete(controller.signal)).stopReason).toBe('aborted');
    expect(backup).not.toHaveBeenCalled();
    expect(store.finish.mock.calls.map((call) => call[2])).toEqual(['release']);
  });

  it('returns input errors without cooling a supplier or repeating the same invalid request', async () => {
    const first = await serve((_request, response) => {
      response.writeHead(400, { 'content-type': 'application/json' });
      response.end('{"error":{"message":"maximum context length exceeded"}}');
    });
    const backup = vi.fn(
      (_request: IncomingMessage, response: ServerResponse) => reply(response),
    );
    const next = await serve(backup);
    const { complete, store } = await pool([node('a', first), node('b', next)]);
    expect(await complete()).toMatchObject({
      stopReason: 'error',
      errorMessage: expect.stringContaining('消息内容过长'),
    });
    expect(backup).not.toHaveBeenCalled();
    expect(store.finish.mock.calls.map((call) => call[2])).toEqual(['release']);
  });

  it('fails finitely when all nodes are cooling', async () => {
    const trace = vi.fn();
    const { complete, store } = await pool(
      [node('a', 'http://127.0.0.1:1')],
      health(['a']),
      { trace },
    );
    const result = await complete();
    expect(result.stopReason).toBe('error');
    expect(result.errorMessage).toContain('没有可用的模型通道');
    expect(result.errorMessage).not.toContain('限流');
    expect(store.finish).not.toHaveBeenCalled();
    expect(trace).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'model_pool_node_skipped',
        nodeId: 'a',
        reason: 'claim_denied',
      }),
    );
    expect(trace).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'model_pool_exhausted',
        level: 'error',
        reason: 'no_claimable_nodes',
        attemptedNodeIds: [],
        skippedNodeIds: ['a'],
      }),
    );
  });
});

describe('weighted pool selection', () => {
  it('keeps new nodes neutral and bounds penalties from independent observations', () => {
    const sample = {
      id: 'a',
      samples: 10,
      failures: 0,
      throttled: 0,
      pending: 0,
      firstMs: 350,
      consecutive: 0,
    };
    expect(routingFactor()).toBe(1);
    expect(routingFactor(sample)).toBe(1);
    for (const delta of [
      { firstMs: 3000 },
      { consecutive: 1 },
      { pending: 3 },
      { failures: 2 },
    ]) {
      expect(routingFactor({ ...sample, ...delta })).toBeLessThan(1);
    }
    expect(
      routingFactor({ ...sample, failures: 3, throttled: 3 }),
    ).toBeLessThan(routingFactor({ ...sample, failures: 3 }));
    expect(
      routingFactor({
        ...sample,
        firstMs: 45000,
        consecutive: 20,
        failures: 10,
      }),
    ).toBe(0.05);
  });
  it('chooses a healthy alternative on the same random ticket and degrades to configured weights when statistics fail', async () => {
    const base = await serve((_req, res) => reply(res));
    const nodes = [node('slow', base, 2), node('fast', base)];
    for (const outage of [false, true]) {
      const store = health();
      store.recent = vi.fn(async () => {
        if (outage) throw new Error('test outage');
        return new Map([
          [
            'slow',
            {
              id: 'slow',
              samples: 10,
              failures: 5,
              throttled: 3,
              pending: 3,
              firstMs: 8000,
              consecutive: 1,
            },
          ],
        ]);
      });
      const host = {
        signal: new AbortController().signal,
        beforeModel: vi.fn(),
        afterModel: vi.fn(),
      };
      const { complete } = await pool(nodes, store, {
        host: host as unknown as TurnHost,
        random: () => 0.5,
      });
      expect((await complete()).stopReason).toBe('stop');
      expect(host.beforeModel.mock.calls[0][0].node.modelConfigId).toBe(
        outage ? 'slow' : 'fast',
      );
      expect(host.afterModel).toHaveBeenCalledTimes(1);
    }
  });
  it('implements the exact weight proportions and never repeats a node within a call', () => {
    const nodes = [
      node('a', 'https://a.example', 3),
      node('b', 'https://b.example', 1),
    ];
    let firstCount = 0;
    for (let index = 0; index < 1000; index += 1) {
      const order = weightedNodeOrder(nodes, () => (index + 0.5) / 1000);
      if (order[0].modelConfigId === 'a') firstCount += 1;
      expect(new Set(order.map((entry) => entry.modelConfigId)).size).toBe(2);
    }
    expect(firstCount).toBe(750);
  });
});

describe('V2 provider tools and board receipts', () => {
  const fixedTools = [
    'get_current_time',
    'get_ganzhi_by_datetime',
    'reverse_ganzhi',
    'render_visualization',
    'create_paipan',
    'get_session_board',
    'ask_user',
  ].sort();
  afterEach(() => {
    vi.restoreAllMocks();
  });
  type RequestBody = {
    messages: Array<{
      role: string;
      content: unknown;
      tool_call_id?: string;
      tool_calls?: { id: string; function: { name: string } }[];
    }>;
    tools?: Array<{ name?: string; function?: { name: string } }>;
  };
  function toolsOf(request: RequestBody) {
    return request.tools?.map((tool) => tool.name ?? tool.function?.name) ?? [];
  }
  function setup(n: RuntimeModelPoolNode, userMessage: string) {
    vi.spyOn(databaseModelPoolHealth, 'claim').mockResolvedValue({
      generation: 0,
      token: null,
    });
    vi.spyOn(databaseModelPoolHealth, 'finish').mockResolvedValue(undefined);
    const turn: TurnRequest = {
      requestId: 'turn',
      executionId: 'run',
      accountId: 'web:a',
      ownerUserId: 'a',
      sessionId: 'local',
      userMessageId: 'question',
      inputKind: 'normal',
      userMessage,
      history: [
        { role: 'user', content: '问财运' },
        { role: 'assistant', content: '你想用哪种方式起卦？' },
      ],
      capabilities: {
        charts: ['iching-paipan', 'bazi-paipan'],
        skills: [],
      },
      memoryScope: {
        ownerUserId: 'a',
        actorKey: 'user:a',
        subjectId: 'self:a',
        contextAudience: '',
        audienceKey: 'user:a',
        scopeId: 'a',
        epoch: 1,
        contextGeneration: 0,
        learningEnabled: false,
        recallEnabled: false,
        chatEditingEnabled: false,
      },
      llmRuntime: {
        source: 'official',
        billingMode: 'metered',
        ...n,
        contextWindowTokens: 32000,
        maxOutputTokens: 1000,
        poolNodes: [n],
      },
    };
    const host = {
      signal: new AbortController().signal,
      publish: vi.fn(),
      progress: vi.fn(),
      paipan: vi.fn(),
      memory: vi.fn(),
      visualization: vi.fn(),
      beforeModel: vi.fn(),
      afterModel: vi.fn(),
    } satisfies TurnHost;
    return { turn, host };
  }
  it.each(['openai-completions', 'anthropic-messages'] as const)(
    'sends the real action and matching result after the user command over %s',
    async (api) => {
      const bodies: RequestBody[] = [];
      const url = await serve(async (req, res) => {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        bodies.push(JSON.parse(Buffer.concat(chunks).toString()));
        if (bodies.length === 1)
          return structuredCall(res, api, 'create_paipan', {
            mode: 'create',
            skill: 'iching-paipan',
            input: { method: 'lueshifa' },
          });
        if (api === 'openai-completions') reply(res, '根据风雷益解读。');
        else replyAnthropic(res, 'test');
      });
      const { turn, host } = setup(
        {
          ...node('primary', url),
          piApi: api,
          authMode:
            api === 'openai-completions'
              ? 'openai_api_key'
              : 'anthropic_api_key',
        },
        '用略筮法起一卦，问财',
      );
      const lines = (code: string) =>
        Array.from(code, (c, i) => ({
          position: i + 1,
          yaoValue: Number(c),
          isMoving: /[69]/.test(c),
          shiYing: i === 2 ? '世' : i === 5 ? '应' : '',
        }));
      const board = {
        sourceMessageId: 'this-draw',
        source: 'official_paipan' as const,
        skill: 'iching-paipan',
        isCurrent: true,
        promptText: '六爻排盘，本卦益，三爻动，变卦家人。',
        artifactData: {
          method: 'lueshifa',
          yaoString: '786877',
          dongYaoCount: 1,
          benGua: { guaName: '益', yaoList: lines('786877') },
          zhiGua: { guaName: '家人', yaoList: lines('787877') },
        },
      };
      turn.sessionBoardContexts = [
        { ...board, sourceMessageId: 'earlier-draw' },
      ];
      host.paipan.mockResolvedValue({
        ok: true,
        mode: 'create',
        sessionId: turn.sessionId,
        board,
      });
      await runSharedTurn(turn, host);
      expect(host.paipan).toHaveBeenCalledOnce();
      expect(host.beforeModel).toHaveBeenCalledTimes(2);
      expect(bodies).toHaveLength(2);
      expect(bodies[0].messages.at(-1)?.role).toBe('user');
      expect(JSON.stringify(bodies[0].messages)).not.toContain('this-draw');
      expect(host.paipan.mock.calls[0][0]).toMatchObject({
        toolCallId: 'real_action',
      });
      const [user, call, result] = bodies[1].messages.slice(-3);
      expect(JSON.stringify(user)).toContain('用略筮法起一卦，问财');
      expect(call.role).toBe('assistant');
      expect(JSON.stringify(call)).toContain('create_paipan');
      expect(JSON.stringify(call)).toContain('lueshifa');
      if (api === 'openai-completions') {
        expect(result.role).toBe('tool');
        expect(result.tool_call_id).toBeTruthy();
        expect(result.tool_call_id).toBe(call.tool_calls?.[0].id);
      } else {
        const use = (call.content as { type: string; id: string }[]).find(
          (c) => c.type === 'tool_use',
        );
        expect(use?.id).toBeTruthy();
        expect(result.content).toContainEqual(
          expect.objectContaining({
            type: 'tool_result',
            tool_use_id: use!.id,
          }),
        );
      }
      for (const fact of [
        'this-draw',
        '略筮法',
        '786877',
        '风雷益',
        '风火家人',
        '三爻发动',
      ])
        expect(JSON.stringify(result)).toContain(fact);
      const receipt = JSON.stringify(result);
      expect(receipt).toContain('本卦世在三爻，应在上爻');
      expect(receipt).toContain('初爻=7（静）、二爻=8（静）、三爻=6（动）');
      expect(receipt).not.toContain('earlier-draw');
      expect(receipt).not.toContain('yaoList');
      expect(receipt).not.toContain('truncatedJson');
      expect(receipt.split(board.promptText)).toHaveLength(2);
      expect(toolsOf(bodies[0]).sort()).toEqual(fixedTools);
      expect(
        turn.sessionBoardContexts
          ?.filter((board) => board.isCurrent)
          .map((b) => b.sourceMessageId),
      ).toEqual(['earlier-draw']);
    },
  );
  it.each(['anthropic-messages', 'openai-completions'] as const)(
    'passes a multi-field reply and the original request to %s before drawing',
    async (api) => {
      const bodies: RequestBody[] = [];
      const url = await serve(async (req, res) => {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        bodies.push(JSON.parse(Buffer.concat(chunks).toString()));
        if (bodies.length === 1)
          return structuredCall(res, api, 'create_paipan', {
            mode: 'create',
            skill: 'qimen-paipan',
            input: {
              solarDate: '2026-12-26',
              hour: 23,
              minute: 30,
              panType: '转盘',
            },
          });
        if (api === 'openai-completions') reply(res, '已排盘。');
        else replyAnthropic(res, 'test', ['已排盘。']);
      });
      const { turn, host } = setup(
        {
          ...node('primary', url),
          piApi: api,
          authMode:
            api === 'openai-completions'
              ? 'openai_api_key'
              : 'anthropic_api_key',
        },
        '转盘\n就用现在',
      );
      turn.history = [
        { role: 'user', content: '起一个奇门盘' },
        { role: 'assistant', content: '哪种盘式？\n起局时间？' },
      ];
      turn.capabilities!.charts = ['qimen-paipan'];
      turn.questionReply = [
        { title: '哪种盘式？', answer: '转盘' },
        { title: '起局时间？', answer: '就用现在（2026-12-26 23:30）' },
      ];
      host.paipan.mockResolvedValue({
        ok: true,
        mode: 'create',
        sessionId: turn.sessionId,
        board: {
          source: 'official_paipan',
          skill: 'qimen-paipan',
          sourceMessageId: 'qm-board',
          promptText: '奇门转盘',
          artifactData: { 盘式: '转盘', 排局: '阳一局上' },
        },
      });
      const done = await runSharedTurn(turn, host);
      expect(host.paipan).toHaveBeenCalledOnce();
      expect(host.paipan.mock.calls[0][0]).toMatchObject({
        mode: 'create',
        skill: 'qimen-paipan',
        input: {
          panType: '转盘',
          solarDate: '2026-12-26',
          hour: 23,
          minute: 30,
        },
      });
      expect(bodies).toHaveLength(2);
      expect(JSON.stringify(bodies[0].messages)).toContain('起一个奇门盘');
      const sent = JSON.stringify(bodies[0]);
      expect(sent).toContain('answers');
      expect(sent).toContain('## create_paipan');
      expect(JSON.stringify(bodies[0].messages)).not.toMatch(
        /bazi-paipan|iching-paipan|## read\b|## grep\b/,
      );
      expect(sent).toContain('## render_visualization');
      expect(sent).toContain('原样插入返回的 reference');
      expect(sent).toContain('Vega-Lite');
      expect(sent).toContain('data.values');
      for (const value of [
        '哪种盘式？',
        '转盘',
        '起局时间？',
        '就用现在（2026-12-26 23:30）',
      ])
        expect(JSON.stringify(bodies[0].messages.at(-1))).toContain(value);
      expect(JSON.stringify(bodies[1].messages.at(-1))).toContain('qm-board');
      expect(done.text).toBe('已排盘。');
      expect(done.metadata).not.toMatchObject({ questions: expect.any(Array) });
    },
  );
  it.each([
    '问财运',
    '起一个奇门盘',
    '六爻报数 38 72 19',
    '用大衍法起一卦',
    '随机给我一个六爻卦',
    '起个卦',
    '这个盘怎么看？',
    '按现在起个奇门转盘',
    '不用生成',
    '就按上面那个时间',
    '请按原话解释 <｜｜DSML｜｜ calls>',
  ])(
    'passes free text through unchanged and never synthesizes a tool call or a card: %s',
    async (text) => {
      const bodies: RequestBody[] = [];
      const url = await serve(async (req, res) => {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        bodies.push(JSON.parse(Buffer.concat(chunks).toString()));
        reply(res, '只讨论原问题。');
      });
      const { turn, host } = setup(node('pass', url), text);
      const done = await runSharedTurn(turn, host);
      expect(done.status).toBe('success');
      expect(bodies).toHaveLength(1);
      expect(bodies[0].messages.at(-1)).toMatchObject({
        role: 'user',
        content: text,
      });
      expect(host.paipan).not.toHaveBeenCalled();
      expect(toolsOf(bodies[0]).sort()).toEqual(fixedTools);
    },
  );
  it.each([
    ['openai-completions', 'iching-paipan', [8, 9, 8, 8, 8, 8]],
    ['openai-completions', 'jingzhan-paipan', [8, 9, 8, 8, 8, 8]],
    ['anthropic-messages', 'jingzhan-paipan', [8, 9, 8, 8, 8, 8]],
    ['anthropic-messages', 'iching-paipan', 898888],
  ] as const)(
    'accepts a structured manual cast via %s for %s without repeating the draw',
    async (api, skill, yao) => {
      const bodies: RequestBody[] = [];
      const url = await serve(async (req, res) => {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        bodies.push(JSON.parse(Buffer.concat(chunks).toString()));
        if (bodies.length === 1)
          return structuredCall(res, api, 'create_paipan', {
            mode: 'create',
            skill,
            input: { method: 'manual', yao },
          });
        if (api === 'openai-completions')
          reply(res, '初爻为8，二爻为9，二爻动。');
        else replyAnthropic(res, 'cast', ['初爻为8，二爻为9，二爻动。']);
      });
      const { turn, host } = setup(
        {
          ...node('cast', url),
          piApi: api,
          authMode:
            api === 'openai-completions'
              ? 'openai_api_key'
              : 'anthropic_api_key',
        },
        '自下而上 898888。',
      );
      turn.capabilities!.charts = [skill];
      const lines = (code: string) =>
        Array.from(code, (v, i) => ({
          position: i + 1,
          yaoValue: Number(v),
          isMoving: v === '9',
          shiYing: i === 2 ? '世' : i === 5 ? '应' : '',
        }));
      host.paipan.mockResolvedValue({
        ok: true,
        mode: 'create',
        sessionId: turn.sessionId,
        board: {
          sourceMessageId: 'this-cast',
          source: 'official_paipan',
          skill,
          promptText: '师之坤',
          artifactData: {
            method: 'manual',
            yaoString: '898888',
            dongYaoCount: 1,
            benGua: { guaName: '师', yaoList: lines('898888') },
            zhiGua: { guaName: '坤', yaoList: lines('888888') },
          },
        },
      });
      const result = await runSharedTurn(turn, host);
      expect(result.status).toBe('success');
      expect(host.paipan).toHaveBeenCalledOnce();
      expect(host.paipan.mock.calls[0][0]).toMatchObject({
        skill,
        input: { method: 'manual', yao: '898888' },
      });
      expect(bodies).toHaveLength(2);
      expect(JSON.stringify(bodies[1].messages.at(-1))).toContain(
        '初爻=8（静）、二爻=9（动）',
      );
    },
  );
  it('returns a nonchargeable chart error when a rejected operation ends with a false success', async () => {
    let n = 0;
    const url = await serve((req, res) => {
      if (++n === 1)
        return structuredCall(res, 'openai-completions', 'create_paipan', {
          mode: 'create',
          skill: 'iching-paipan',
          input: { method: 'manual', yao: '123' },
        });
      reply(res, '盘已排好。');
    });
    const { turn, host } = setup(node('failed', url), '起一卦');
    host.paipan.mockResolvedValue({
      ok: false,
      code: 'PAIPAN.PARAM_INVALID',
      error: '错误爻码',
    });
    const done = await runSharedTurn(turn, host);
    expect(done).toMatchObject({
      status: 'error',
      publicReasonCode: 'invalid_chart',
    });
    expect(done.text).not.toContain('盘已排好');
    expect(JSON.stringify(host.publish.mock.calls)).not.toContain('盘已排好');
  });
  it('keeps tool definitions stable after a chart is created and binds the receipt', async () => {
    const bodies: RequestBody[] = [];
    const url = await serve(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      bodies.push(JSON.parse(Buffer.concat(chunks).toString()));
      if (bodies.length > 1) return reply(res, '排盘完成。');
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      sse(res, {
        choices: [
          {
            index: 0,
            delta: {
              role: 'assistant',
              tool_calls: [
                {
                  index: 0,
                  id: 'provider-action',
                  type: 'function',
                  function: {
                    name: 'create_paipan',
                    arguments: JSON.stringify({
                      mode: 'create',
                      skill: 'bazi-paipan',
                      input: { solarDate: '1990-05-15', hour: 12 },
                    }),
                  },
                },
              ],
            },
            finish_reason: null,
          },
        ],
      });
      sse(res, {
        choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
      });
      res.end('data: [DONE]\n\n');
    });
    const { turn, host } = setup(
      node('primary', url),
      '请排八字，公历1990年5月15日中午12时',
    );
    host.paipan.mockResolvedValue({
      ok: true,
      mode: 'create',
      sessionId: turn.sessionId,
      board: {
        sourceMessageId: 'provider-draw',
        source: 'official_paipan',
        skill: 'bazi-paipan',
        isCurrent: true,
        promptText: '四柱盘面',
      },
    });
    await runSharedTurn(turn, host);
    expect(host.paipan).toHaveBeenCalledOnce();
    expect(bodies).toHaveLength(2);
    expect(toolsOf(bodies[0])).toEqual(
      expect.arrayContaining([
        'create_paipan',
        'ask_user',
        'get_session_board',
      ]),
    );
    expect(toolsOf(bodies[1])).toContain('get_session_board');
    expect(toolsOf(bodies[1])).toEqual(toolsOf(bodies[0]));
    expect(toolsOf(bodies[1]).sort()).toEqual(fixedTools);
    expect(JSON.stringify(bodies[1].messages.at(-1))).toContain(
      'provider-draw',
    );
  });
  it('ends a redundant reference loop without reading or injecting the same chapter twice', async () => {
    const bodies: RequestBody[] = [];
    const url = await serve(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString());
      bodies.push(body);
      if (bodies.length <= 3)
        return structuredCall(res, 'openai-completions', 'read', {
          path: 'K1/SKILL.md',
        });
      reply(res, '使用已有资料。');
    });
    const { turn, host } = setup(node('repeat', url), '参考资料');
    turn.capabilities!.skills = [
      {
        name: '测试',
        id: 's',
        revision: 'r',
        generation: 'g',
        checksum: 'c',
        priority: 50,
        scope: '解读',
      },
    ];
    const readReference = vi.fn(async () => [
      { path: 'SKILL.md', body: 'unique-test-chapter' },
    ]);
    const answer = await runSharedTurn(turn, { ...host, readReference });
    expect(answer.metadata).toMatchObject({ duplicate_reads: 2 });
    expect(readReference).toHaveBeenCalledOnce();
    expect(bodies).toHaveLength(4);
    expect(toolsOf(bodies[3])).toEqual([]);
    expect(JSON.stringify(bodies[3])).not.toMatch(
      /tool_calls|tool_call_id|本轮已有该项结果/,
    );
    expect(
      JSON.stringify(bodies[3].messages).match(/unique-test-chapter/g),
    ).toHaveLength(1);
  });
  it('keeps reading new chapters across a protocol switch and closes only after a repeated loop', async () => {
    vi.spyOn(databaseModelPoolHealth, 'recent').mockResolvedValue(new Map());
    const bodies: RequestBody[] = [];
    let primaryCalls = 0;
    const primary = await serve((req, res) => {
      req.resume();
      if (++primaryCalls === 1)
        return structuredCall(res, 'openai-completions', 'create_paipan', {
          mode: 'create',
          skill: 'qimen-paipan',
          input: {},
        });
      res.destroy();
    });
    const backup = await serve(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      bodies.push(JSON.parse(Buffer.concat(chunks).toString()));
      if (bodies.length <= 16)
        return structuredCall(res, 'anthropic-messages', 'read', {
          path:
            bodies.length === 1
              ? 'K1/SKILL.md'
              : 'K1/part' + Math.min(bodies.length, 14) + '.md',
        });
      replyAnthropic(res, 'deepseek-flash', [
        '根据你选的时间范围，结合这张盘来看。',
      ]);
    });
    const { turn, host } = setup(node('first', primary), '问近期');
    turn.summary = '更早的对话摘录';
    turn.questionReply = [{ title: '想看多久？', answer: '接下来三个月' }];
    turn.capabilities!.charts = ['qimen-paipan'];
    turn.capabilities!.skills = [
      {
        name: '参考资料',
        id: 's',
        revision: 'r',
        generation: 'g',
        checksum: 'c',
        priority: 50,
        scope: '解读',
      },
    ];
    turn.llmRuntime.poolNodes!.push({
      ...node('backup', backup),
      model: 'deepseek-flash',
      piApi: 'anthropic-messages',
      authMode: 'anthropic_api_key',
    });
    host.paipan.mockResolvedValue({
      ok: true,
      mode: 'create',
      sessionId: turn.sessionId,
      board: {
        source: 'official_paipan',
        skill: 'qimen-paipan',
        sourceMessageId: 'original',
        promptText: '阳遁四局，开门在离九宫',
        artifactData: { 盘式: '转盘' },
      },
    });
    const readReference = vi.fn(async (_ref, path: string) => [
      { path, body: '参考内容-' + path },
    ]);
    const result = await runSharedTurn(turn, { ...host, readReference });
    expect(primaryCalls).toBe(2);
    expect(bodies).toHaveLength(17);
    expect(readReference).toHaveBeenCalledTimes(14);
    for (const body of bodies.slice(0, -1))
      expect(toolsOf(body)).toContain('read');
    const final = bodies.at(-1)!;
    expect(toolsOf(final)).toEqual([]);
    const sent = JSON.stringify(final);
    expect(sent).toContain('问财运');
    expect(sent).toContain('更早的对话摘录');
    expect(final.messages.at(-1)?.role).toBe('user');
    expect(sent).toContain('接下来三个月');
    expect(sent).toContain('开门在离九宫');
    expect(sent).toContain('参考内容-part14.md');
    expect(sent).not.toMatch(
      /本轮工具|tool_use|tool_result|create_paipan|real_action/,
    );
    expect(result.status).toBe('success');
    expect(result.metadata).toMatchObject({
      steps: 18,
      operations: 17,
      duplicate_reads: 2,
      reading: { boardMessageId: 'original' },
    });
    expect(host.paipan).toHaveBeenCalledOnce();
    expect(host.afterModel).toHaveBeenCalledTimes(19);
  });
  it('keeps fixed tools and permission-based tools independent of wording and reads no skill bodies eagerly', async () => {
    const bodies: RequestBody[] = [];
    const url = await serve(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      bodies.push(JSON.parse(Buffer.concat(chunks).toString()));
      reply(res, 'ok');
    });
    const { turn, host } = setup(node('fixed', url), '你好');
    const soul = getDefaultAgentRuntimeDeps().soulStore;
    vi.spyOn(soul, 'canEdit').mockResolvedValue(true);
    vi.spyOn(soul, 'read').mockResolvedValue('');
    host.memory.mockResolvedValue({
      ok: false,
      code: 'MEMORY.DISABLED',
      error: 'off',
    });
    const readReference = vi.fn(async () => [
      { path: 'SKILL.md', body: 'unrequested chapter text' },
    ]);
    turn.capabilities!.skills = [
      {
        name: '测试资料',
        id: 'test',
        revision: 'r',
        generation: 'g',
        checksum: 'c',
        priority: 50,
        scope: '解读',
      },
    ];
    const withSkills = [...fixedTools, 'read', 'grep'].sort();
    for (const text of [
      '你好',
      '东京现在是白天吗',
      '现在几点',
      '把最后一句改成白话',
      '按四柱反查一下',
      '你能做什么？',
      '只用文字回复',
    ]) {
      await runSharedTurn(
        { ...turn, userMessage: text },
        { ...host, readReference },
      );
      expect(toolsOf(bodies.at(-1)!).sort()).toEqual(withSkills);
      const sent = JSON.stringify(bodies.at(-1));
      expect(sent).toContain('测试资料 · K1/SKILL.md');
      for (const tool of withSkills) expect(sent).toContain('## ' + tool);
      expect(sent).not.toMatch(/三小段|点题的一句话|首段用|答复前核对/);
      expect(JSON.stringify(bodies.at(-1))).not.toContain(
        'unrequested chapter text',
      );
    }
    const all = [
      ...withSkills,
      'read_soul',
      'search_memory',
      'get_memory_source',
    ].sort();
    const owner = {
      ...turn.memoryScope!,
      ownerAudience: true,
      recallEnabled: true,
      chatEditingEnabled: true,
    };
    for (const text of ['你好', '把最后一句改成白话', '记住我的习惯']) {
      await runSharedTurn(
        { ...turn, memoryScope: owner, userMessage: text },
        { ...host, readReference },
      );
      expect(toolsOf(bodies.at(-1)!).sort()).toEqual(all);
    }
    expect(readReference).not.toHaveBeenCalled();
    expect(host.paipan).not.toHaveBeenCalled();
    expect(host.visualization).not.toHaveBeenCalled();
    expect(host.memory.mock.calls.every(([op]) => op.mode === 'prepare')).toBe(
      true,
    );
    expect(host.progress).not.toHaveBeenCalled();
    for (const action of ['remember', 'update', 'forget', 'soul'] as const) {
      await runSharedTurn(
        {
          ...turn,
          memoryScope: owner,
          memoryAction: action,
          userMessage: '本轮选择了操作',
        },
        { ...host, readReference },
      );
      expect(toolsOf(bodies.at(-1)!).sort()).toEqual(
        [...all, action === 'soul' ? 'edit_soul' : action + '_memory'].sort(),
      );
    }
    vi.mocked(soul.canEdit).mockResolvedValue(false);
    await runSharedTurn(
      { ...turn, memoryScope: { ...owner, chatEditingEnabled: false } },
      { ...host, readReference },
    );
    expect(toolsOf(bodies.at(-1)!).sort()).toEqual(
      [...withSkills, 'read_soul', 'search_memory', 'get_memory_source'].sort(),
    );
  });
  it('recovers when the provider asks again and attempts a second chart after a successful draw', async () => {
    const bodies: RequestBody[] = [];
    const url = await serve(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      bodies.push(JSON.parse(Buffer.concat(chunks).toString()));
      if (bodies.length > 2) return reply(res, '沿用本轮的八字盘。');
      const create = {
        name: 'create_paipan',
        arguments: JSON.stringify({
          mode: 'create',
          skill: 'bazi-paipan',
          input: { solarDate: '1990-05-15', hour: 12 },
        }),
      };
      const ask = {
        name: 'ask_user',
        arguments: JSON.stringify({
          questions: [{ title: '请再告诉我出生日期？' }],
        }),
      };
      const calls = bodies.length === 1 ? [create] : [create, ask];
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      sse(res, {
        choices: [
          {
            index: 0,
            delta: {
              role: 'assistant',
              tool_calls: calls.map((fn, index) => ({
                index,
                id: 'call_' + bodies.length + '_' + index,
                type: 'function',
                function: fn,
              })),
            },
            finish_reason: null,
          },
        ],
      });
      sse(res, {
        choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
      });
      res.end('data: [DONE]\n\n');
    });
    const { turn, host } = setup(
      node('duplicate', url),
      '请按生辰排八字，公历1990年5月15日中午12时。',
    );
    host.paipan.mockResolvedValue({
      ok: true,
      mode: 'create',
      sessionId: turn.sessionId,
      board: {
        source: 'official_paipan',
        sourceMessageId: 'one-only',
        skill: 'bazi-paipan',
        isCurrent: true,
        promptText: '四柱盘面',
      },
    });
    const done = await runSharedTurn(turn, host);
    expect(host.paipan).toHaveBeenCalledOnce();
    expect(bodies).toHaveLength(3);
    for (const body of bodies) expect(toolsOf(body).sort()).toEqual(fixedTools);
    expect(done.text).toBe('沿用本轮的八字盘。');
    expect(done.metadata).not.toMatchObject({ questions: expect.any(Array) });
    expect(JSON.stringify(bodies[2].messages.slice(-2))).toContain('已经完成');
  });
  it.each([true, false])(
    'ends a rejected creation without soliciting a text-only tool call, repeated inputs=%s',
    async (repeat) => {
      const limit = repeat ? 2 : 5;
      const bodies: RequestBody[] = [];
      const url = await serve(async (req, res) => {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        bodies.push(JSON.parse(Buffer.concat(chunks).toString()));
        if (bodies.length > limit)
          return reply(
            res,
            '<｜｜DSML｜｜ calls><｜｜DSML｜｜ invoke name="create_paipan">userConfirmed',
          );
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        sse(res, {
          choices: [
            {
              index: 0,
              delta: {
                role: 'assistant',
                tool_calls: [
                  {
                    id: 'attempt_' + bodies.length,
                    index: 0,
                    type: 'function',
                    function: {
                      name: 'create_paipan',
                      arguments: JSON.stringify({
                        mode: 'create',
                        skill: 'iching-paipan',
                        input: repeat
                          ? { method: 'dayan' }
                          : { method: 'three', numbers: [bodies.length] },
                      }),
                    },
                  },
                ],
              },
              finish_reason: null,
            },
          ],
        });
        sse(res, {
          choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
        });
        res.end('data: [DONE]\n\n');
      });
      const { turn, host } = setup(node('tool-limit', url), '介绍一下六爻');
      host.paipan.mockResolvedValue({
        ok: false,
        code: 'PAIPAN.PARAM_INVALID',
        error: '当前问题未要求起卦。',
      });
      const result = await runSharedTurn(turn, host);
      expect(bodies).toHaveLength(limit);
      for (const body of bodies) {
        expect(toolsOf(body).sort()).toEqual(fixedTools);
        expect(JSON.stringify(body)).not.toContain('本轮工具调用已结束');
      }
      expect(result).toMatchObject({
        status: 'error',
        publicReasonCode: 'invalid_chart',
      });
      expect(host.paipan).toHaveBeenCalledTimes(repeat ? 1 : limit);
      expect(JSON.stringify([result, host.publish.mock.calls])).not.toMatch(
        /DSML|userConfirmed/,
      );
    },
  );

  it.each(['anthropic-messages', 'openai-completions'] as const)(
    'rejects textual DSML from %s without executing or showing it',
    async (api) => {
      const markup =
        '<｜｜DSML｜｜ calls>\n<｜｜DSML｜｜ invoke name="create_paipan">userConfirmed</｜｜DSML｜｜ invoke>';
      const url = await serve((req, res) =>
        api === 'anthropic-messages'
          ? replyAnthropic(res, 'test', Array.from(markup))
          : reply(res, markup),
      );
      const { turn, host } = setup(
        {
          ...node('bad-format', url),
          piApi: api,
          authMode:
            api === 'openai-completions'
              ? 'openai_api_key'
              : 'anthropic_api_key',
        },
        '请介绍排盘功能',
      );
      const result = await runSharedTurn(turn, host);
      expect(result).toMatchObject({
        status: 'error',
        publicReasonCode: 'invalid_output',
      });
      expect(host.paipan).not.toHaveBeenCalled();
      expect(JSON.stringify([result, host.publish.mock.calls])).not.toMatch(
        /DSML|create_paipan|userConfirmed/,
      );
    },
  );
});
