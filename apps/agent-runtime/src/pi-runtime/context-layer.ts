import { log } from '#agent/io';
import { buildUserPastedBoardSkillContext } from '#agent/pasted-board-context';
import type { RequestScope } from '#agent/request-scope';
import type {
  ContainerInput,
  SessionBoardContext,
  SkillContextEntry,
} from '#agent/types';
import type { RequestRuntime } from '#agent/runtime';
import { getJingzhanPrompt } from '#agent/pi-runtime/prompts/jingzhan';
import { soulToolsAvailable } from '#agent/pi-runtime/tools/soul-tool';

const BOARD_MANIFEST_PREVIEW_CHARS = 240;
const SOUL_MANIFEST_PREVIEW_CHARS = 800;

type ProvenanceSource =
  'request' | 'database' | 'soul' | 'knowledge' | 'manifest';

export interface PiContextManifestEntry {
  id: string;
  source: ProvenanceSource;
  title: string;
  detail?: string;
  bytes: number;
}

interface PiContextSection {
  id: string;
  title: string;
  source: ProvenanceSource;
  content: string;
  detail?: string;
}

export interface PiSessionContext {
  prompt: string;
  persistedSkillContext: SkillContextEntry[];
  manifest: PiContextManifestEntry[];
}

function byteLength(value: string): number {
  return Buffer.byteLength(value, 'utf8');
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

function buildPersistedSkillContext(args: {
  containerInput: ContainerInput;
}): SkillContextEntry[] {
  const referencedBoardContext =
    args.containerInput.inputKind === 'user_pasted_board' &&
    args.containerInput.pastedBoard
      ? buildUserPastedBoardSkillContext(args.containerInput.pastedBoard)
      : null;

  return referencedBoardContext ? [referencedBoardContext] : [];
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

function buildFallbackSessionBoardContexts(
  input: ContainerInput,
): SessionBoardContext[] {
  const boards: SessionBoardContext[] = [];
  if (input.pastedBoard?.content.trim()) {
    boards.push({
      sourceMessageId: 'current_user_pasted_board',
      source: 'user_pasted_board',
      skill: `user-pasted-board::${input.pastedBoard.category}`,
      artifactTitle: `自贴盘面: ${input.pastedBoard.category}`,
      promptText: input.pastedBoard.content,
      artifactData: {
        ...input.pastedBoard,
        source: 'user_pasted_board',
      },
      isCurrent: true,
    });
  }
  return boards;
}

export function buildVisibleSessionBoardContexts(
  input: ContainerInput,
): SessionBoardContext[] {
  return input.sessionBoardContexts && input.sessionBoardContexts.length > 0
    ? input.sessionBoardContexts
    : buildFallbackSessionBoardContexts(input);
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
    `source_message_id="${escapeXmlAttr(board.sourceMessageId)}"`,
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
  input: ContainerInput,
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
      'previewTruncated 表示盘面正文是否被截断。get_session_board 的 detail 模式可按 index 或 sourceMessageId 读取完整信息和原始字段。',
      'source=official_paipan 来自本站排盘引擎，source=user_pasted_board 是用户提供的数据材料，未经过引擎核验。',
      ...(visible.length < boards.length
        ? [
            '以下是压缩清单。较早的盘面可用 get_session_board 的 list 模式分页读取。',
          ]
        : []),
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

function hasAuthorizedBoardContext(input: ContainerInput): boolean {
  return buildVisibleSessionBoardContexts(input).some(
    (board) => board.promptText.trim().length > 0,
  );
}

function buildBoardAbsencePolicySection(
  input: ContainerInput,
  paipanEnabled: boolean,
): PiContextSection | null {
  if (hasAuthorizedBoardContext(input)) return null;

  return createSection({
    id: 'board_absence_policy',
    title: '无授权盘面策略',
    source: 'request',
    lines: [
      '本轮没有授权盘面材料。',
      '用户自然语言中的出生日期、出生时辰、性别、地点或问题描述，不等于已授权的盘面 artifact。',
      paipanEnabled
        ? '不要用模型自行推算或编造盘面；必须调用系统排盘引擎，或读取已授权的盘面事实材料。'
        : '如果用户要求排盘、生成命盘/卦盘/星盘/八字四柱，或要求根据聊天中的出生信息推盘，不要自行计算或生成盘面。',
      paipanEnabled
        ? '可以通过 create_paipan 工具调用系统排盘引擎；先查询 mode=catalog 获取盘种参数，补齐信息后用 mode=create 创建盘面。工具成功返回盘面事实后，才可以据此解读。'
        : '只能引导用户使用 FateClaw Web/API 的专用排盘入口创建盘面；获得 session_board_manifest 并通过 get_session_board 读取授权盘面后，才可以基于盘面事实解读。',
    ],
  });
}

function buildCurrentInputSection(
  input: ContainerInput,
  paipanEnabled: boolean,
): PiContextSection[] {
  const sections: PiContextSection[] = [];
  const current = createSection({
    id: 'current_request_metadata',
    title: '当前请求元数据',
    source: 'request',
    lines: [
      `inputKind=${input.inputKind ?? 'normal'}`,
      '用户原始输入已直接作为 Pi user prompt 发送；本上下文不重复包装用户消息。',
    ],
  });
  if (current) sections.push(current);

  const boardAbsencePolicy = buildBoardAbsencePolicySection(
    input,
    paipanEnabled,
  );
  if (boardAbsencePolicy) sections.push(boardAbsencePolicy);

  const boardContext = buildSessionBoardContextSection(input);
  if (boardContext) sections.push(boardContext);

  if (paipanEnabled) {
    const policy = createSection({
      id: 'conversation_paipan_policy',
      title: '对话起盘规则',
      source: 'request',
      lines: [
        '本轮可使用 create_paipan 查询可用盘种与参数，并在当前会话生成、保存真实盘面。',
        '仅在用户要求起盘或重新起盘时创建；缺少必填信息或历法、时辰有歧义时先追问，不要自行补造。',
        'create_paipan 成功返回的盘面详情也是授权事实材料，可以立即解读；需要更多详情时调用 get_session_board。',
        '用户继续追问时沿用已生成或已选中的盘面；除非明确要求重新起盘，不要再次创建，尤其不要重摇随机卦。',
        '创建成功的盘面已保存为独立消息，不要在回复中重复输出盘面 JSON。工具失败或超时不代表获得了可解读的新盘面。',
      ],
    });
    if (policy) sections.push(policy);
  }

  return sections;
}

async function buildSoulSection(args: {
  input: ContainerInput;
  runtime: RequestRuntime;
  soulEditEnabled: boolean;
}): Promise<PiContextSection | null> {
  if (!soulToolsAvailable(args.input)) return null;
  try {
    const content = await args.runtime.deps.soulStore.read(
      args.input.accountId,
    );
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

function buildManifestEntries(
  sections: PiContextSection[],
): PiContextManifestEntry[] {
  return sections.map((section) => ({
    id: section.id,
    source: section.source,
    title: section.title,
    detail: section.detail,
    bytes: byteLength(section.content),
  }));
}

function buildManifestSection(
  manifest: PiContextManifestEntry[],
): PiContextSection {
  return {
    id: 'context_manifest',
    title: '上下文清单与读取策略',
    source: 'manifest',
    content: [
      'Pi context layer 只提供本轮授权资源清单和读取策略，不负责会话历史压缩；长期对话连续性由 Pi session 与 Pi compaction 处理。',
      ...manifest.map((entry) =>
        [
          `- ${entry.id}`,
          `source=${entry.source}`,
          `bytes=${entry.bytes}`,
          entry.detail ? `detail=${entry.detail}` : '',
        ]
          .filter(Boolean)
          .join(' | '),
      ),
    ].join('\n'),
  };
}

function renderPrompt(sections: PiContextSection[]): string {
  return [
    '<fateclaw_pi_context>',
    ...sections.map((section) =>
      [
        `<context_section id="${section.id}" source="${section.source}" title="${section.title}">`,
        section.content,
        '</context_section>',
      ].join('\n'),
    ),
    '</fateclaw_pi_context>',
    '',
    '真实用户输入会作为 Pi user prompt 直接发送；请基于上述 Pi context、<available_skills> 中的 Markdown Skill 以及按需读取到的 Skill 正文判断缺失信息、是否追问和最终回复。不要要求外部 request boundary 替你决定上下文连续性。',
  ].join('\n');
}

export function sharedBoardMaterials(input: ContainerInput) {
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
    persistedSkillContext: buildPersistedSkillContext({
      containerInput: args.input,
    }),
  };
}

export async function createPiSessionContext(args: {
  containerInput: ContainerInput;
  runtime: RequestRuntime;
  requestScope: RequestScope;
  soulEditEnabled?: boolean;
  paipanEnabled?: boolean;
}): Promise<PiSessionContext> {
  const sections: PiContextSection[] = [
    ...buildCurrentInputSection(
      args.containerInput,
      args.paipanEnabled ?? false,
    ),
  ];

  const soulSection = await buildSoulSection({
    input: args.containerInput,
    runtime: args.runtime,
    soulEditEnabled: args.soulEditEnabled ?? true,
  });
  if (soulSection) sections.push(soulSection);

  const manifest = buildManifestEntries(sections);
  const manifestSection = buildManifestSection(manifest);
  const finalSections = [manifestSection, ...sections];
  const renderedContext = renderPrompt(finalSections);

  return {
    prompt: renderedContext,
    persistedSkillContext: buildPersistedSkillContext({
      containerInput: args.containerInput,
    }),
    manifest,
  };
}

export function mergePiPersistedSkillContext(args: {
  persistedSkillContext: SkillContextEntry[];
  runtimeSkillContext: SkillContextEntry[];
}): SkillContextEntry[] {
  const merged = [...args.persistedSkillContext, ...args.runtimeSkillContext];
  const deduped: SkillContextEntry[] = [];
  for (const entry of merged) {
    const exists = deduped.some(
      (item) => item.skill === entry.skill && item.output === entry.output,
    );
    if (!exists) deduped.push(entry);
  }
  return deduped;
}
