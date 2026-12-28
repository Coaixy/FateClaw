import { log } from '#agent/io';
import type { TurnRequest, SessionBoardContext } from '#agent/types';
import { getJingzhanPrompt } from '#agent/pi-runtime/prompts/jingzhan';
import { soulToolsAvailable } from '#agent/pi-runtime/tools/soul-tool';

const BOARD_MANIFEST_PREVIEW_CHARS = 240;
const SOUL_MANIFEST_PREVIEW_CHARS = 800;

type ProvenanceSource =
  'request' | 'database' | 'soul' | 'knowledge' | 'manifest';

interface PiContextSection {
  id: string;
  title: string;
  source: ProvenanceSource;
  content: string;
  detail?: string;
}

function truncatePreview(
  value: string,
  maxChars: number,
): {
  value: string;
  truncated: boolean;
} {
  if (value.length <= maxChars) {
    return { value, truncated: false };
  }
  const head = Math.floor(maxChars * 0.65);
  const tail = Math.max(0, maxChars - head - 80);
  return {
    value: [
      value.slice(0, head),
      `\n...[预览已截断，省略 ${value.length - head - tail} 字符；需要全文请使用对应读取工具]...\n`,
      tail > 0 ? value.slice(value.length - tail) : '',
    ].join(''),
    truncated: true,
  };
}

function createSection(
  args: Omit<PiContextSection, 'content'> & {
    lines: Array<string | null | undefined>;
  },
): PiContextSection | null {
  const content = args.lines
    .filter((line): line is string => line !== undefined && line !== null)
    .join('\n')
    .trim();
  if (!content) return null;
  return {
    id: args.id,
    title: args.title,
    source: args.source,
    content,
    detail: args.detail,
  };
}

function escapeXmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeXmlAttr(value: string): string {
  return escapeXmlText(value).replace(/"/g, '&quot;');
}

export function buildVisibleSessionBoardContexts(
  input: TurnRequest,
): SessionBoardContext[] {
  return input.sessionBoardContexts ?? [];
}

function renderBoardManifest(
  board: SessionBoardContext,
  index: number,
  includeCurrent: boolean,
): string {
  const attrs = [
    `index="${index + 1}"`,
    `current="${board.isCurrent ? 'true' : 'false'}"`,
    `source="${escapeXmlAttr(board.source)}"`,
    `skill="${escapeXmlAttr(board.skill)}"`,
    board.artifactTitle
      ? `title="${escapeXmlAttr(board.artifactTitle)}"`
      : null,
    `version_id="${escapeXmlAttr(board.versionId)}"`,
    board.createdAt ? `created_at="${escapeXmlAttr(board.createdAt)}"` : null,
  ]
    .filter((attr): attr is string => Boolean(attr))
    .join(' ');
  const direct =
    includeCurrent &&
    (board.isCurrent || board.selectedByUser) &&
    (board.selectedByUser ||
      board.source === 'user_pasted_board' ||
      ['iching-paipan', 'qimen-paipan'].includes(board.skill));
  const preview = truncatePreview(
    board.promptText.trim(),
    direct ? 4000 : BOARD_MANIFEST_PREVIEW_CHARS,
  );
  return [
    `<board ${attrs}>`,
    getJingzhanPrompt(board.skill),
    `hasArtifactData=${board.artifactData !== undefined}`,
    `previewTruncated=${preview.truncated}`,
    'preview:',
    escapeXmlText(preview.value),
    '</board>',
  ]
    .filter((line): line is string => line !== null)
    .join('\n');
}

export function buildSessionBoardContextSection(
  input: TurnRequest,
  summarizeHistory = false,
): PiContextSection | null {
  const boards = buildVisibleSessionBoardContexts(input);
  if (boards.length === 0) return null;
  const current = boards.find((board) => board.isCurrent);
  const visible = boards
    .map((board, index) => ({ board, index }))
    .filter(
      ({ board, index }) =>
        !summarizeHistory ||
        board.isCurrent ||
        board.selectedByUser ||
        index < 4,
    );
  const selected = visible.filter(({ board }) => board.selectedByUser);
  const binding =
    selected.length === 2
      ? `用户指定甲盘为 index=${selected[0].index + 1}，乙盘为 index=${selected[1].index + 1}。`
      : selected.length === 1
        ? `用户指定了 index=${selected[0].index + 1} 的盘面。`
        : current
          ? 'current=true 表示最近使用的盘面，不一定是本次讨论的对象。'
          : '';
  return createSection({
    id: 'session_board_manifest',
    title: '当前会话盘面清单',
    source: 'database',
    lines: [
      `本会话包含 ${boards.length} 个已授权盘面。${binding}`,
      summarizeHistory
        ? 'previewTruncated 表示盘面正文是否被截断。'
        : 'previewTruncated 表示盘面正文是否被截断。get_session_board 的 detail 模式可按 index 或 versionId 读取完整信息和原始字段。',
      'source=official_paipan 来自本站排盘引擎，source=user_pasted_board 是用户提供的数据材料，未经过引擎核验。',
      visible.length < boards.length ? '以下仅列出部分盘面。' : null,
      ...visible.map(({ board, index }) =>
        renderBoardManifest(
          board,
          index,
          !summarizeHistory ||
            Boolean(board.selectedByUser) ||
            board.source === 'user_pasted_board',
        ),
      ),
    ],
  });
}

async function buildSoulSection(args: {
  input: TurnRequest;
  soulStore: import('@fateclaw/contracts/agent').SoulStore;
  soulEditEnabled: boolean;
}): Promise<PiContextSection | null> {
  if (!soulToolsAvailable(args.input)) return null;
  try {
    const content = await args.soulStore.read();
    if (!content.trim()) return null;
    const preview = truncatePreview(
      content.trim(),
      SOUL_MANIFEST_PREVIEW_CHARS,
    );
    return createSection({
      id: 'soul_manifest',
      title: '用户 Soul 清单',
      source: 'soul',
      lines: [
        `previewTruncated=${preview.truncated}`,
        args.soulEditEnabled ? '本轮可编辑个人设定。' : '本轮个人设定只读。',
        ...preview.value.split('\n').map((line) => '> ' + line),
      ],
    });
  } catch (error) {
    log(
      `pi context soul load failed: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return null;
  }
}

export function sharedBoardMaterials(input: TurnRequest) {
  const board = buildSessionBoardContextSection(input, true);
  return board ? '## 会话盘面\n' + board.content : '';
}

export async function buildSharedMaterials(
  args: Parameters<typeof buildSoulSection>[0],
) {
  const soul = await buildSoulSection(args);
  return {
    materials: [
      sharedBoardMaterials(args.input),
      soul ? '## 用户表达偏好\n' + soul.content : undefined,
    ]
      .filter(Boolean)
      .join('\n\n'),
  };
}
