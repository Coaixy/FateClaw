import type { OfficialSkillRef, TurnHost } from '@fateclaw/contracts/agent';

// The first row in a family is the broad topic. The others are narrower
// searches. The vocabulary never names or selects a skill or a chart.
const vocabulary = [
  [
    '财运 財運 钱财 赚钱 赚到钱 挣钱 挣到钱 进账 有钱 来钱 财富 求财 财源 财帛 财利 得财 进财 财货 财路 财气 发财',
    '收入 工资 薪水 涨薪 加薪 正财 收益 现金流',
    '存钱 攒钱 留住钱 存不住 攒不住 破财 漏财 守财 财库 聚财 聚散',
    '生意 经商 经营 盈利 利润 亏损 投资 交易 买卖 开店 开铺 偏财 外财',
    '回款 收款 讨债 要账 追债 欠款 还款 欠钱 欠的钱 欠我 还钱 讨钱 催款 货款 尾款 要回钱 把钱要 拿回钱 收回钱',
    '借钱 借财 借贷 贷款 融资',
    '放债 放贷 借出去 借给 利息',
    '财星 财爻 妻财 财旺',
  ],
  [
    '事业 事業 工作 职场 前程 职业 官禄 职位',
    '找工作 面试 求职 应聘 录用 入职 offer',
    '换工作 跳槽 离职 辞职 调岗 调动 转岗 裁员 失业',
    '晋升 升职 升迁 提拔 官运 功名 升降',
    '创业 合伙 经营 开店 开铺',
  ],
  [
    '感情 恋爱 婚恋 姻缘 缘分 婚姻 婚事 情感',
    '桃花 脱单 脫單 喜欢我 喜不喜欢 追求 正缘 遇对象 找对象 相亲 恋爱对象 异性缘',
    '爱不爱 能在一起 结婚 夫妻 婚配 恋人 男朋友 女朋友',
    '复合 冷战 分手 挽回 和好 旧情复燃',
    '离婚 外遇 分居 第三者 出轨',
  ],
  [
    '学业 學業 考运 考试 读书 升学 高考 考研 上岸 考公 成绩 录取 学历 学校 文凭 求学 科举',
  ],
  ['合作 合伙 合同 签约 谈判 客户 谋望 谋事 托人'],
  ['出行 旅行 旅游 出差 出国 远行 行人 归期 音信 道途'],
  ['失物 丢了 丢东西 寻物 丢失 遗失 被偷 被窃 盗贼 走失 寻人'],
  ['房子 买房 卖房 房产 住房 搬家 住处 家宅 阳宅 置产 田宅 风水'],
  ['家庭 家人 亲人 父母 爸妈 兄弟 姐妹 六亲', '子女 孩子 怀孕 生育 孕产 求子'],
  ['健康 身体 生病 疾病 病症 问病 伤病 求医'],
  ['官司 诉讼 起诉 应诉 纠纷 词讼 官非'],
  ['运势 運勢 运气 近况 流年 大运 年运'],
].map((family) => family.map((group) => group.split(' ')));

const normalize = (text: string) => text.normalize('NFKC').toLowerCase();

function searchTerms(text: string, automatic: boolean) {
  const query = normalize(text.trim()).replace(
    /^[钱錢][呢啊呀吗嘛?！!。\s]*$/,
    '财运',
  );
  const weights = new Map<string, number>();
  function add(words: string[], weight: number) {
    for (const word of words)
      weights.set(word, Math.max(weights.get(word) ?? 0, weight));
  }
  if (!automatic) add(query.split(/[,、;\s]+/u).filter(Boolean), 8);
  for (const [topic, ...aspects] of vocabulary) {
    const broad = topic.filter((word) => query.includes(word));
    if (broad.length) {
      add(broad, 6);
      add(topic, 3);
      add(aspects.flat(), 1);
    }
    for (const aspect of aspects) {
      const specific = aspect.filter((word) => query.includes(word));
      if (!specific.length) continue;
      add(specific, 7);
      add(aspect, 5);
      add(topic, 1);
    }
  }
  return [...weights.entries()];
}

type Hit = {
  id: string;
  path: string;
  title: string;
  excerpt: string;
  score: number;
  topical: boolean;
  words: string;
};

function clip(text: string, length: number) {
  const chars = Array.from(text.replace(/\s+/gu, ' ').trim());
  return chars.length > length
    ? chars.slice(0, length).join('') + '…'
    : chars.join('');
}

function matchFile(content: string, terms: ReturnType<typeof searchTerms>) {
  const text = content.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '');
  const normalized = normalize(text);
  const matched = terms.filter(([word]) => normalized.includes(word));
  if (!matched.length) return;
  const lines = text.split(/\r?\n/u);
  const title =
    lines.find((line) => /^#\s+/.test(line))?.replace(/^#\s+/, '') ?? '';
  let headingScore = 0,
    titleScore = 0,
    best = 0,
    excerpt = '',
    count = 0;
  for (const [i, line] of lines.entries()) {
    if (!line.trim()) continue;
    const lower = normalize(line);
    let score = 0,
      first = -1,
      strongest = 0;
    for (const [word, weight] of matched) {
      const at = lower.indexOf(word);
      if (at < 0) continue;
      if (weight > strongest) {
        first = at;
        strongest = weight;
      }
      score += weight;
    }
    if (!score) continue;
    count++;
    if (/^#\s/.test(line)) {
      titleScore = Math.max(titleScore, strongest);
      continue;
    }
    const heading = /^#+\s/.test(line);
    if (heading) headingScore = Math.max(headingScore, strongest);
    // A heading or a focused passage is more useful than a long list of words.
    const value =
      strongest * 5 +
      Math.min(score, 14) +
      (heading ? 5 : 0) +
      (i < 8 && !heading && line.length > 20 ? 9 : 0);
    if (value > best) {
      best = value;
      excerpt = heading
        ? [line, lines[i + 1], lines[i + 2]].join(' ')
        : line.slice(Math.max(0, first - 24));
    }
  }
  return {
    title: clip(title, 47),
    score:
      (titleScore ? 35 + titleScore * 12 : 0) +
      headingScore * 11 +
      best +
      Math.min(count, 12) +
      Math.min(matched.length, 10),
    topical: titleScore > 0 || headingScore >= 3,
    words: matched
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([word]) => word)
      .join('、'),
    excerpt: clip(
      excerpt
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .replace(/[#*|>\x60]/g, ' '),
      100,
    ),
  };
}

const pageSize = 24;
export const MAX_TOPIC_CONTEXT = 1800;

export function createSkillSearch(
  skills: OfficialSkillRef[],
  load: NonNullable<TurnHost['skillDocuments']>,
  used: Set<string>,
  charts: string[],
) {
  const positions = new Map(skills.map((s, i) => [s.id, i]));
  const visible = new Set<string>();
  async function find(terms: ReturnType<typeof searchTerms>, page?: number) {
    const automatic = page === undefined;
    if (!terms.length || !skills.length) return '';
    const hits: Hit[] = [];
    const library = (await load()).filter(({ id }) => positions.has(id));
    for (const { id, files } of library) {
      const position = positions.get(id);
      if (position === undefined) continue;
      const skill = skills[position];
      for (const file of files) {
        if (!/\.md$/i.test(file.path)) continue;
        const hit = matchFile(file.content, terms);
        if (!hit) continue;
        const index = /(?:^|\/)(?:SKILL|index|glossary)\.md$/i.test(file.path);
        hits.push({
          ...hit,
          id,
          path: 'K' + (position + 1) + '/' + file.path,
          title: hit.title || skill.name,
          score:
            hit.score +
            (skill.chart && charts.includes(skill.chart) ? 200 : 0) -
            (index ? 35 : 0),
        });
      }
    }
    if (!hits.length) return '';
    hits.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
    const best = new Map<string, Hit>();
    for (const hit of hits) if (!best.has(hit.id)) best.set(hit.id, hit);
    const start = ((page ?? 1) - 1) * pageSize;
    const shown = automatic
      ? [...best.values()].slice(0, 12)
      : hits.slice(start, start + pageSize);
    const lines = [
      '检索了 ' +
        library.length +
        ' 份资料，在 ' +
        best.size +
        ' 份资料的 ' +
        hits.length +
        ' 个文件中找到相关词。' +
        (automatic
          ? '以下为候选章节，可用 read 直接查原文。'
          : '第 ' + page + ' 页。'),
    ];
    let length = lines[0].length;
    let displayed = 0;
    for (const hit of shown) {
      const heading =
        '> ' +
        hit.path +
        ' · ' +
        hit.title +
        (automatic && !hit.topical ? '（提及' + hit.words + '）' : '');
      const snippet =
        hit.excerpt && (!automatic || hit.topical) ? '\n> ' + hit.excerpt : '';
      length += heading.length + snippet.length + 1;
      if (automatic && length > MAX_TOPIC_CONTEXT - 48) break;
      lines.push(heading + snippet);
      visible.add(hit.path);
      used.add(hit.id);
      displayed++;
    }
    if (automatic && hits.length > displayed)
      lines.push('其余命中可用 grep 按主题分页查阅。');
    if (!automatic && start + pageSize < hits.length)
      lines.push('继续检索 page=' + (page + 1));
    return lines.join('\n');
  }
  return {
    visible,
    find(query: string, page: number) {
      return find(searchTerms(query, false), page);
    },
    async suggest(
      query: string,
      progress: (status: 'running' | 'completed' | 'failed') => void,
    ) {
      const terms = searchTerms(query, true);
      if (!terms.length) return '';
      progress('running');
      try {
        const result = await find(terms);
        progress('completed');
        return result;
      } catch {
        progress('failed');
        return '';
      }
    },
  };
}
