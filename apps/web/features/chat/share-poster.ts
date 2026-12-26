import type { SharedChatSession } from './api';

const POSTER_WIDTH = 1080;
const POSTER_HEIGHT = 1440;
const DISPLAY_FONT = '"LetFate Song", "Songti SC", "STSong", serif';
const QUESTION_FONT =
  '"LetFate Kai", "LetFate Kai Extended", "Kaiti SC", "KaiTi", serif';
const TEXT_FONT = '"PingFang SC", "Microsoft YaHei", sans-serif';
const INK = '#292722';
const MUTED = '#626860';
const PAPER = '#faf9f6';
const ACCENT = '#a63f29';

export interface SharePosterCopy {
  appName: string;
  nature: string;
  systems: string;
  questionLabel: string;
  scanTitle: string;
  scanHint: string;
}

export function getShareQuestion(session: SharedChatSession): string {
  // Direct chart requests contain birth details rather than the user's question.
  const question = session.messages
    .filter(
      (message) =>
        !message.is_bot_message &&
        message.metadata?.kind !== 'board_request' &&
        message.content.trim(),
    )
    .sort((left, right) => left.timestamp.localeCompare(right.timestamp))[0];
  return question?.content.trim() || session.title.trim();
}

export function wrapPosterText(
  text: string,
  maxWidth: number,
  maxLines: number,
  measure: (value: string) => number,
): { lines: string[]; truncated: boolean } {
  const graphemes = Array.from(
    new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(
      text.replace(/\s+/g, ' ').trim(),
    ),
    (segment) => segment.segment,
  );
  const lines: string[] = [];
  const closing = /^[，。！？：；、…）》」』】”’,.!?;:)]/;
  const opening = /^[（《「『【“‘(]/;
  let start = 0;
  while (start < graphemes.length) {
    let end = start + 1;
    while (
      end < graphemes.length &&
      measure(graphemes.slice(start, end + 1).join('')) <= maxWidth
    ) {
      end++;
    }
    if (end < graphemes.length && lines.length === maxLines - 1) {
      const last = graphemes.slice(start, end);
      while (last.length && measure(last.join('') + '…') > maxWidth) last.pop();
      lines.push(last.join('').trimEnd() + '…');
      return { lines, truncated: true };
    }
    if (end < graphemes.length) {
      // Prefer a clause break for a two-line question, without adding a third line.
      if (start === 0 && graphemes.length <= end * 2) {
        const pause = graphemes
          .slice(0, end)
          .findLastIndex((char) => /^[，。！？；]/.test(char));
        if (
          pause >= end / 3 &&
          measure(graphemes.slice(pause + 1).join('')) <= maxWidth
        ) {
          end = pause + 1;
        }
      }
      while (
        end > start + 1 &&
        (closing.test(graphemes[end]) || opening.test(graphemes[end - 1]))
      ) {
        end--;
      }
    }
    lines.push(graphemes.slice(start, end).join('').trim());
    start = end;
    while (graphemes[start] === ' ') start++;
  }
  return { lines, truncated: false };
}

// Artwork is decorative. A missing image should not prevent sharing the question and QR code.
async function loadArtwork(path: string) {
  const image = new Image();
  image.src = path;
  try {
    await image.decode();
    return image;
  } catch {
    return null;
  }
}

export async function renderSharePoster({
  question,
  url,
  copy,
}: {
  question: string;
  url: string;
  copy: SharePosterCopy;
}): Promise<Blob> {
  const [{ default: QRCode }, seal, scene] = await Promise.all([
    import('qrcode'),
    loadArtwork('/art/mark.webp'),
    loadArtwork('/art/river.webp'),
    // Canvas measures the actual font once, before baking the lines into the PNG.
    document.fonts
      .load(
        `600 46px ${DISPLAY_FONT}`,
        copy.appName + copy.nature + copy.scanTitle,
      )
      .catch(() => []),
    document.fonts.load(`76px ${QUESTION_FONT}`, question).catch(() => []),
  ]);
  const canvas = document.createElement('canvas');
  canvas.width = POSTER_WIDTH;
  canvas.height = POSTER_HEIGHT;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas unavailable');

  let fontSize = 76;
  let layout = { lines: [] as string[], truncated: false };
  for (const size of [76, 68, 60, 52, 46, 40]) {
    fontSize = size;
    context.font = `${fontSize}px ${QUESTION_FONT}`;
    layout = wrapPosterText(
      question,
      910,
      Math.floor(450 / (size * 1.45)),
      (value) => context.measureText(value).width,
    );
    if (!layout.truncated) break;
  }
  context.fillStyle = PAPER;
  context.fillRect(0, 0, POSTER_WIDTH, POSTER_HEIGHT);
  if (scene) {
    // Match the home composition, with extra clear space behind long questions.
    context.drawImage(scene, 0, 400, POSTER_WIDTH, 720);
    const textBottom = 346 + layout.lines.length * fontSize * 1.45;
    const fade = context.createLinearGradient(
      0,
      textBottom,
      0,
      Math.min(textBottom + 220, 970),
    );
    fade.addColorStop(0, PAPER);
    fade.addColorStop(1, PAPER + '00');
    context.fillStyle = fade;
    context.fillRect(0, 400, POSTER_WIDTH, 720);
  }
  if (seal) context.drawImage(seal, 80, 76, 94, 94);
  const brandX = seal ? 196 : 84;

  context.textBaseline = 'top';
  context.fillStyle = INK;
  context.font = `600 46px ${DISPLAY_FONT}`;
  context.fillText(copy.appName, brandX, 82, 236);
  context.font = `20px ${TEXT_FONT}`;
  context.fillStyle = MUTED;
  context.fillText('LETFATE', brandX + 2, 144);

  context.textAlign = 'right';
  context.font = `600 32px ${DISPLAY_FONT}`;
  context.fillText(copy.nature, 994, 86, 540);
  context.font = `22px ${TEXT_FONT}`;
  context.fillText(copy.systems, 994, 139, 540);

  context.textAlign = 'left';
  context.fillStyle = ACCENT;
  context.font = `600 32px ${DISPLAY_FONT}`;
  context.fillText(copy.questionLabel, 86, 274, 900);
  context.font = `${fontSize}px ${QUESTION_FONT}`;
  context.fillStyle = INK;
  layout.lines.forEach((line, index) => {
    context.fillText(line, 82, 346 + index * fontSize * 1.45);
  });

  context.font = `600 36px ${DISPLAY_FONT}`;
  context.fillText(copy.scanTitle, 84, 1190, 620);
  context.fillStyle = MUTED;
  context.font = `24px ${TEXT_FONT}`;
  context.fillText(copy.scanHint, 86, 1254, 620);
  context.font = `20px ${TEXT_FONT}`;
  context.fillText(new URL(url).host, 86, 1336, 620);

  const qr = await QRCode.toCanvas(url, {
    errorCorrectionLevel: 'M',
    margin: 4,
    width: 246,
    color: { dark: '#292722', light: '#ffffff' },
  });
  context.imageSmoothingEnabled = false;
  context.drawImage(qr, 758, 1150, 246, 246);

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('PNG export failed'));
    }, 'image/png');
  });
}
