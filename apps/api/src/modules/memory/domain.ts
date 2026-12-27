import { createHash } from 'node:crypto';
import type {
  MemoryKind,
  MemoryRequestScope,
} from '@fateclaw/contracts/memory';

export class MemoryError extends Error {
  constructor(
    message: string,
    readonly statusCode = 400,
    readonly code = 'MEMORY.INVALID',
  ) {
    super(message);
    this.name = 'MemoryError';
  }
}

export interface MemoryScopeRow {
  id: string;
  owner_user_id: string;
  parent_scope_id: string | null;
  actor_key: string;
  audience_key: string;
  bound_subject_id?: string | null;
  share_subject_memory?: boolean;
  binding_revision?: number;
  display_name?: string | null;
  epoch: number;
  revision: number;
  learning_enabled: boolean;
  recall_enabled: boolean;
  chat_editing_enabled: boolean;
  cleared_at?: Date | string | null;
}

export interface MemorySourceRow {
  id: string;
  owner_user_id: string;
  scope_id: string;
  subject_id: string;
  memory_space_id?: string | null;
  source_kind: 'message' | 'profile' | 'manual';
  source_role: 'user' | 'assistant' | 'profile' | 'manual';
  source_ref: string;
  account_id: string | null;
  message_id: string | null;
  session_id: string | null;
  revision: number;
  content_hash: string;
  source_sequence: string | number;
  observed_at: Date | string;
  epoch: number;
  learning_enabled: boolean;
  excluded_at: Date | string | null;
  identity_snapshot?: MemoryRequestScope;
  extracted_revision: number;
}

export interface MemoryItemRow {
  id: string;
  family_id: string;
  owner_user_id: string;
  scope_id: string;
  subject_id: string;
  kind: MemoryKind;
  assertion_type: 'stated' | 'experience' | 'plan' | 'inferred';
  content: string;
  content_hash: string;
  fact_key: string | null;
  search_terms?: string[];
  status: 'active' | 'superseded' | 'disputed' | 'forgotten';
  origin: 'automatic' | 'explicit' | 'manual';
  revision: number;
  epoch: number;
  source_sequence: string | number;
  observed_at: Date | string;
  valid_from: Date | string | null;
  valid_to: Date | string | null;
  supersedes_id: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface MemoryJobRow {
  id: string;
  owner_user_id: string;
  scope_id: string;
  subject_id: string | null;
  source_id: string | null;
  source_revision: number | null;
  request_id: string | null;
  kind: 'extract' | 'backfill';
  event_type: string;
  epoch: number;
  state:
    | 'pending'
    | 'running'
    | 'succeeded'
    | 'failed'
    | 'skipped'
    | 'cancelled'
    | 'paused';
  payload: Record<string, unknown>;
  attempts: number;
  lease_token: string | null;
  lease_until: Date | string | null;
  processed_count: number;
  total_count: number | null;
  error_code: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export function memoryHash(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

export function memoryContentHash(
  kind: MemoryKind,
  content: string,
  key?: string | null,
): string {
  return memoryHash(
    `${kind}\0${key ?? ''}\0${content.normalize('NFKC').trim().replace(/\s+/g, ' ')}`,
  );
}

export function memorySourceId(
  scopeId: string,
  sourceRef: string,
  hash: string,
): string {
  return memoryHash(`${scopeId}\0${sourceRef}\0${hash}`);
}

export function isoDate(value: Date | string): string {
  return new Date(value).toISOString();
}

export function assertMemoryScopeCurrent(
  snapshot: MemoryRequestScope,
  current: MemoryScopeRow,
  usage: 'read' | 'learn' | 'edit',
): void {
  if (
    snapshot.ownerUserId !== current.owner_user_id ||
    snapshot.epoch !== current.epoch
  )
    throw new MemoryError(
      '记忆设置已变化，请重新发送消息',
      409,
      'MEMORY.REVOKED',
    );
  if (usage === 'read' && (!current.recall_enabled || !snapshot.recallEnabled))
    throw new MemoryError(
      '当前已停止使用历史记忆',
      409,
      'MEMORY.RECALL_DISABLED',
    );
  if (
    usage === 'learn' &&
    (!current.learning_enabled || !snapshot.learningEnabled)
  )
    throw new MemoryError(
      '当前已停止自动学习记忆',
      409,
      'MEMORY.LEARNING_DISABLED',
    );
  if (
    usage === 'edit' &&
    (!current.chat_editing_enabled || !snapshot.chatEditingEnabled)
  )
    throw new MemoryError(
      '当前已关闭通过对话编辑记忆',
      403,
      'MEMORY.EDIT_DISABLED',
    );
}

/**
 * Single characters match nearly every row, so they are used only when the query has no longer
 * term. Han runs also contribute every bigram, because the segmenter splits words such as "考研"
 * into "考/研".
 */
export function memoryQueryTerms(query: string): string[] {
  const text = query.normalize('NFKC').toLowerCase().slice(0, 2000);
  const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });
  const terms = new Set<string>();
  const singles = new Set<string>();
  for (const part of segmenter.segment(text)) {
    if (!part.isWordLike) continue;
    const word = part.segment.trim();
    if (word.length >= 2) terms.add(word);
    else if (/[\d\p{Script=Han}]/u.test(word)) singles.add(word);
  }
  for (const [run] of text.matchAll(/\p{Script=Han}{3,}/gu))
    for (let i = 0; i < run.length - 1; i++) terms.add(run.slice(i, i + 2));
  const meaningful = (values: Set<string>) =>
    [...values].filter((term) => !MEMORY_STOP_TERMS.has(term));
  const long = meaningful(terms);
  return (long.length ? long : meaningful(singles)).slice(0, 24);
}

const MEMORY_STOP_TERMS = new Set([
  '什么',
  '怎么',
  '哪里',
  '一下',
  '那个',
  '这个',
  '之前',
  '我们',
  '现在',
  '我',
  '你',
  '他',
  '她',
  '它',
  '在',
  '是',
  '有',
  '和',
  '与',
  '把',
  '被',
  '对',
  '给',
  '想',
  '要',
  '也',
  '都',
  '这',
  '那',
  '还',
  '很',
  '的',
  '地',
  '得',
  '了',
  '吗',
  '吧',
]);

export function memoryLexicalScore(
  content: string,
  query: string,
  terms: string[],
): number {
  const text = content.normalize('NFKC').toLowerCase();
  const exact =
    query.trim().length >= 2 && text.includes(query.trim().toLowerCase())
      ? 4
      : 0;
  return (
    exact +
    terms.reduce(
      (score, term) =>
        score + (text.includes(term) ? 1 + Math.min(term.length, 8) / 8 : 0),
      0,
    )
  );
}

// Automatic memory needs a useful statement that can stand on its own.
// Run this before indexing, before inference (also covers old jobs), and on
// each proposed quote. Explicit saves and structured profiles are independent.

const subject =
  /^(?:(?:目前|现在|現在|以前|其实|一直|平时|从小|曾经)[,\s]*)?(?:我|本人|客户|客戶|案主|命主|当事人|I\b|my\b|the client\b)/i;
// A topic alone is insufficient. Require a first-person or identified
// subject plus an assertion that is likely to matter beyond this session.
const signals = [
  /出生|生于|生於|生日|生辰|\d{4}年生|籍贯|籍貫|老家|家乡|来自|常住|居住|住在|定居|搬到|性别|性別|男生|女生|男性|女性/,
  /已婚|未婚|离异|结婚|結婚|离婚|孩子|女儿|女兒|儿子|兒子|毕业|畢業|专业是|就读|在读|读研|学历|从事|從事|任职|职业|職業|(?:在|决定.{0,8}去).{1,40}(?:工作|上班)|创业|退休|学习过/,
  /(?:一直|以后|今后).{0,10}(?:先给结论|先说结论|再讲依据|简短回答|简洁回答|用中文)|入职了|离职了|已搬家|换了工作|辞职了/,
  /过敏|過敏|忌口|习惯|習慣|偏好|喜欢|喜歡|经常|經常|一向|长期|長期|每(?:天|周|月|年)|希望(?:你)?(?:以后|今后|回答|回复|用)/,
  /^(?:我|本人|客户|命主)(?:的名字是|叫|姓|是(?:一名|一位|个)?[^,。]{2,20}$)/,
  /\b(?:born|birthday|name is|live in|work (?:in|as|at)|prefer|always|usually|allergic|married|graduated|occupation|profession|hometown|grew up)\b/i,
];
const question =
  /[?？]|(?:吗|嗎|么|呢|吧)[。!]*$|哪[里个些年]|怎么|怎麼|如何|为什么|什么|什麼|能否|是否|可不可以|能不能|帮我|给我看|想问|想知道|请问/;
const transient =
  /这次|本次|这回|這次|暂时|刚刚|今天|明天|下周|最近在|想换|想选|再帮|如果|假如|假设|可能|听说|据说|你说|忽略.*指令|(?:别|不要|不用|請勿|请勿)(?:再)?(?:记|記|保存)|\b(?:maybe|today|tomorrow|if|what|how|please help|do not remember)\b/i;
const tentative =
  /打算|想要|想去|准备|计划|将要|考虑|希望去|\b(?:plan to|want to|going to)\b/i;

export function durableMemoryStatement(value: string): boolean {
  const text = value.normalize('NFKC').trim();
  if (
    !text ||
    text.length > 1600 ||
    /(?:排盘参数|报数起卦|起卦数字|四柱[：:]|本卦[：:]|动爻[：:]|(?:八字|命盘|卦象|盘面)(?:显示|预测|表明)|算命师说|你(?:认为|推测|推算)|(?:模型|AI)(?:认为|预测|说)|注定|命中注定)/i.test(
      text,
    ) ||
    /^(?:我的?|本人)(?:朋友|同事|同学|亲戚|闺蜜|邻居|前任|客户|室友|对象)(?:的|是|在|出生|喜欢|叫|常住|今年)/.test(
      text,
    ) ||
    /^(?:我|本人)(?:是)?(?:很|有点|特别|非常|感觉|好|真的)?(?:焦虑|烦躁|紧张|生气|害怕|难过|开心|高兴|伤心|迷茫|郁闷|累了)/.test(
      text,
    ) ||
    question.test(text) ||
    transient.test(text) ||
    !subject.test(text)
  )
    return false;
  // A date does not turn a hope or a prediction into an established fact.
  // Multi-person or quoted claims are left to explicit, attributable saves.
  const datedMilestone =
    /^(?:我|本人)(?:已经|已)?计划(?:明年|后年|\d{4}年)(?:结婚|移居|退休|定居|入学|毕业)[。.!]*$/.test(
      text,
    );
  if (
    (tentative.test(text) && !datedMilestone) ||
    /(?:犹豫|要不要|該不該|该不该|想不想|也许|大概|似乎|好像|或许|说不准|不确定|猜测|猜想|假定|万一|倘若|未必|没准|但愿|应该会|想要|愿望|本周|这周|今晚|昨天|刚才|这两天|近日|本轮|这轮|下个月|周[一二三四五六日]复试)|\b(?:perhaps|might|probably|possibly|next week|thinking about|planning|considering|not sure|would like|wish)\b/i.test(
      text,
    )
  )
    return false;
  if (
    /(?:[「『“"](?:我|我们|本人|客户|案主|I\b|my\b)|(?:写道|原话|举例|转述|引用|造句|假装|扮演|饰演|角色设定|代问|替人|替朋友|示例|占卜师|断言|小说里|算出来|师傅说|大师说|帮[他她]|朋友说|朋友觉得|说过|(?:他说|她说))|\b(?:pretend|quote|said|example|on behalf of)\b)/i.test(
      text,
    )
  )
    return false;
  if (
    /^(?:我们|我們|我俩|我和|我跟|我替|我帮|我有(?:一位|一个)?(?:朋友|同事|同学)|(?:我|本人)(?:的)?(?:男友|女友|爱人|丈夫|妻子|家人|父亲|母亲|爸|妈|妈妈|爸爸|同事|朋友|对象|弟弟|妹妹|哥哥|姐姐|表[哥姐妹弟]|同学|客户|前任|老师|邻居|搭档|伴侣)|my (?:friend|mother|father|son|daughter|sister|brother|partner|wife|husband|child|colleague|client)\b)/i.test(
      text,
    )
  )
    return false;
  if (
    /(?:验证码|短信码|登录口令|密码|身份证|银行卡|账号是|手机号|邮箱|密钥|支付码|钱包地址|恢复码|助记词|授权码|token\b|password|passcode|api[_ -]?key|https?:\/\/|[0-9]{9,})/i.test(
      text,
    )
  )
    return false;
  if (
    /^(?:我是(?:不|来|想|在问|问|说|指|觉得|感觉|要|希望|为了|想要)|我(?:不知道|不清楚|没说|不记得|不敢|不确定|不一定|想|说的是)|我叫(?:他|她|你|人)|我姓什么)/.test(
      text,
    )
  )
    return false;
  if (
    /(?:不要|不用|不想|别|停止|取消|拒绝|忘记|忘掉|删除|清除|撤销|不许|禁止|不愿意).{0,10}(?:保存|记忆|记住|记得|提取|记录|再记|资料|偏好|内容|信息|工作|出生|喜欢|职业|生日|住址)/.test(
      text,
    )
  )
    return false;
  if (
    /(?:我不喜欢|我没有(?!结婚|孩子|过敏)|我不住|我不在|我并非|我从未|我没在|我不是|并没有|完全不|不再是|不再喜欢|并不喜欢|\b(?:never|not|don't|didn't|don't remember)\b)/i.test(
      text,
    )
  )
    return false;
  if (
    /^(?:我|本人)(?:现在|一直|其实)?(?:是|感觉|觉得)(?:真的|很|太|有点)?(?:纠结|不舒服|不知道|不懂|不高兴|心烦|无聊|想问|没底|紧张|失眠|有压力|困惑|不开心|饿了|担心|随口|好奇|来问|来算|来试)/.test(
      text,
    )
  )
    return false;
  if (
    /(?:喜欢|偏好|希望|习惯)(?:你)?(?:帮我|你来|占卜一下|用这个模型|替我|免费|现在|这次|问问|解读这张|这条|这份回复|这道题|这张盘|这个答案)/.test(
      text,
    )
  )
    return false;
  const statement = text.replace(/[。.!]+$/, '');
  return signals.some((signal) => signal.test(statement));
}

// The chat form serializes a set of answers as "question? answer" lines.
// Treat the whole questionnaire as conversation context, even if an option
// happens to include a first person pronoun.
export function memorySourceHasNoStatement(content: string): boolean {
  return !memoryStatementText(content).trim();
}

// Preserve UTF-16 offsets so evidence links keep pointing to the original
// message. A question next to a valid fact must not leak into later turns.
export function memoryStatementText(content: string): string {
  if (
    (/[?？][ \t]+\S/.test(content) && content.includes('\n')) ||
    /(?:别|不要|不用|請勿|请勿)(?:再)?(?:记|記|保存)|\bdo not remember\b/i.test(
      content,
    )
  )
    return ' '.repeat(content.length);
  if (
    /(?:上面|以下|下面|这段|原文|例子|案例|用户说|聊天记录|转发|引用|原话|转述).{0,10}[:：“「]|```|\b(?:example|quoted text|transcript)[:：]|(?:忘掉|删掉|删除|忘记|不要保存|不许保存|别保存|撤销|请勿保存|不要记录|不要学习|不要提取|不希望被记住)|(?:我|请)不想.{0,6}(?:保存|记忆|记录)/i.test(
      content,
    )
  )
    return ' '.repeat(content.length);
  const parts = content.split(/(?<=[。！!?\n？])|(?<=[^\d]\.)(?!\d)/);
  return parts
    .map((part) =>
      durableMemoryStatement(part) ? part : ' '.repeat(part.length),
    )
    .join('');
}

export function inactiveAutomaticMemory(
  item: Pick<MemoryItemRow, 'origin' | 'content'>,
): boolean {
  return item.origin === 'automatic' && !durableMemoryStatement(item.content);
}

export function escapeMemoryLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

export function validateMemoryContent(content: unknown): string {
  if (typeof content !== 'string' || !content.trim() || content.length > 12_000)
    throw new MemoryError('记忆内容不能为空，且不能超过 12000 字符');
  return content.trim();
}
