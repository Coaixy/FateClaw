// Creates one conversation and two chart messages on the local API.
import assert from 'node:assert/strict';

const api = new URL('/api/', process.argv[2] ?? 'http://127.0.0.1:3630');
const token = process.env.FATECLAW_TOKEN;
if (!token) throw new Error('请设置普通测试用户的 FATECLAW_TOKEN');

async function request(path, body, login = true) {
  const response = await fetch(new URL(path, api), {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      ...(login ? { Authorization: 'Bearer ' + token } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(response.status + ' ' + data.error);
  return data;
}

const preview = await request(
  'paipan/preview',
  {
    skill: 'iching-paipan',
    input: {
      method: 'three',
      numbers: [38, 72, 19],
      datetime: '2026-12-23 10:30',
    },
  },
  false,
);
assert.equal(preview.skillContextEntry.artifactData.yaoString, '688878');

const commit = {
  target: 'new_session_from_preview',
  previewId: preview.previewId,
};
const saved = await request('paipan/commit', commit);
const replay = await request('paipan/commit', commit);
assert.equal(replay.session.id, saved.session.id);
assert.equal(replay.requestMessage.id, saved.requestMessage.id);
assert.equal(replay.resultMessage.id, saved.resultMessage.id);

const prefix = 'chat-sessions/s/' + encodeURIComponent(saved.session.id) + '/';
const { boards } = await request(prefix + 'boards');
assert.equal(boards.length, 1);
assert.equal(boards[0].version_id, saved.version_id);
assert.equal(boards[0].chart_id, saved.chart_id);
assert.equal(saved.resultMessage.chart_version_id, saved.version_id);
assert.equal(replay.version_id, saved.version_id);
const original = await request(
  'chat-sessions/boards/' + encodeURIComponent(saved.version_id),
);
assert.deepEqual(original.entry.receipt, preview.skillContextEntry.receipt);
assert.equal(original.summary.generation, 1);

const { ticket } = await request(prefix + 'stream-ticket', {});
const url = new URL(prefix + 'stream', api);
url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
url.searchParams.set('ticket', ticket);
const socket = new WebSocket(url);
try {
  await new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('等待 connected 超时')),
      10_000,
    );
    socket.onmessage = ({ data }) => {
      const event = JSON.parse(data);
      if (event.type === 'connected' && event.sessionId === saved.session.id) {
        clearTimeout(timer);
        resolve();
      }
    };
    socket.onerror = () => {
      clearTimeout(timer);
      reject(new Error('WebSocket 连接失败'));
    };
  });
  console.log('connected', saved.session.id, saved.version_id);
} finally {
  socket.close();
}
