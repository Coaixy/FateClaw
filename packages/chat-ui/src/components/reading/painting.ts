// Seeded scenery is decorative. Its randomness never generates chart facts.
// Every painter uses CSS pixels; the canvas owner handles DPR and visibility.
const tau = Math.PI * 2;
const { sin, cos, abs, floor, min, max, pow } = Math;
const clamp = (t: number) => max(0, min(1, t));
const part = (t: number, start: number, end: number) =>
  clamp((t - start) / (end - start));
const smooth = (t: number) => t * t * (3 - 2 * t);
const decel = (t: number) => 1 - pow(1 - t, 3);
const font = '"Songti SC","Kaiti SC","STSong",serif';
export function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
function dot(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  paint: string | CanvasGradient,
) {
  g.beginPath();
  g.arc(x, y, r, 0, tau);
  g.fillStyle = paint;
  g.fill();
}
function line(
  g: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  color: string,
  width = 1,
) {
  g.strokeStyle = color;
  g.lineWidth = width;
  g.beginPath();
  g.moveTo(x0, y0);
  g.lineTo(x1, y1);
  g.stroke();
}
function path(
  g: CanvasRenderingContext2D,
  points: number[][],
  paint: string | CanvasGradient,
) {
  g.fillStyle = paint;
  g.beginPath();
  points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.closePath();
  g.fill();
}
function ring(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  color: string,
  weight = 1,
  a = 0,
  b = tau,
) {
  g.strokeStyle = color;
  g.lineWidth = weight;
  g.beginPath();
  g.arc(x, y, r, a, b);
  g.stroke();
}
function glow(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  colors: string[],
) {
  const grad = g.createRadialGradient(x, y, 0, x, y, r);
  colors.forEach((c, i) => grad.addColorStop(i / (colors.length - 1), c));
  dot(g, x, y, r, grad);
}
function fade(
  g: CanvasRenderingContext2D,
  y1: number,
  y2: number,
  colors: string[],
) {
  const grad = g.createLinearGradient(0, y1, 0, y2);
  colors.forEach((c, i) => grad.addColorStop(i / (colors.length - 1), c));
  return grad;
}
function label(
  g: CanvasRenderingContext2D,
  s: string,
  x: number,
  y: number,
  sz: number,
  color: string,
) {
  g.fillStyle = color;
  g.font = '500 ' + sz + 'px ' + font;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(s, x, y);
}
function flare(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  c: string,
) {
  g.save();
  g.translate(x, y);
  g.scale(r, r);
  path(
    g,
    [
      [0, -1],
      [0.08, -0.1],
      [0.72, 0],
      [0.08, 0.1],
      [0, 1],
      [-0.08, 0.1],
      [-0.72, 0],
      [-0.08, -0.1],
    ],
    c,
  );
  g.restore();
}
function grain(
  g: CanvasRenderingContext2D,
  w: number,
  h: number,
  random: () => number,
  amount: number,
) {
  g.save();
  for (let i = 0; i < w * h * 0.24 * amount; i++) {
    const x = random() * w,
      y = random() * h;
    g.fillStyle = random() < 0.5 ? '#36190915' : '#fff3d523';
    g.fillRect(x, y, 0.25 + random() * 0.8, 0.25 + random() * 0.85);
  }
  g.restore();
}
function noise(random: () => number, n: number) {
  const v = Array.from({ length: n + 2 }, () => random() * 2 - 1);
  return (p: number) => {
    const x = p * n,
      i = floor(x),
      k = smooth(x - i);
    return v[i] * (1 - k) + v[i + 1] * k;
  };
}
function ridge(
  g: CanvasRenderingContext2D,
  w: number,
  h: number,
  shape: (p: number) => number,
  amplitude: number,
  fill: string | CanvasGradient,
  edge: string,
  random: () => number,
  hatch = 0,
) {
  const levels = [5, 12, 22, 43, 96, 211].map((n) => noise(random, n));
  const points: number[][] = [];
  for (let x = 0; x <= w; x += 0.9) {
    const p = x / w;
    const f = levels.reduce((z, n, i) => z + n(p) * pow(0.57, i), 0);
    const y = shape(p) + f * amplitude;
    points.push([x, y]);
  }
  path(
    g,
    [
      [0, h + 1],
      ...points,
      [w + 1, points[points.length - 1][1]],
      [w + 1, h + 1],
    ],
    fill,
  );
  if (edge) {
    g.beginPath();
    points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.strokeStyle = edge;
    g.lineWidth = 0.7;
    g.stroke();
  }
  if (hatch) {
    g.save();
    g.globalAlpha *= 0.25;
    for (let i = 2; i < points.length - 3; i++) {
      if (random() > 0.57) continue;
      const [x, y] = points[i],
        dy = points[i + 2][1] - points[i - 2][1];
      const l = (0.22 + random()) * hatch;
      g.beginPath();
      g.moveTo(x, y + 1);
      g.bezierCurveTo(
        x + dy * 0.3,
        y + l * 0.35,
        x + dy * 1.5,
        y + l * 0.7,
        x + dy * 1.6 + 3,
        y + l,
      );
      g.lineWidth = 0.25 + random() * 0.6;
      g.strokeStyle = dy < 0 ? '#faf0d668' : '#243c3a95';
      g.stroke();
    }
    g.restore();
  }
  return points;
}
function pine(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  h: number,
  paint: string,
  random: () => number,
) {
  g.save();
  g.translate(x, y);
  g.rotate((random() - 0.5) * 0.28);
  path(
    g,
    [
      [-0.019 * h, 1],
      [0.015 * h, 1],
      [0, -h],
    ],
    paint,
  );
  for (let i = 1; i < 13; i++) {
    const t = i / 14,
      l = h * (0.04 + 0.155 * t);
    for (const sign of [-1, 1]) {
      const yy = -h * (1 - t),
        dx = l * sign * (0.55 + 0.65 * random());
      path(
        g,
        [
          [0, yy - h * 0.14],
          [dx * 0.45, yy - h * 0.03],
          [dx, yy + h * 0.025],
          [dx * 0.5, yy + h * 0.03],
          [dx * 0.82, yy + h * 0.06],
          [0, yy + h * 0.04],
        ],
        paint,
      );
    }
  }
  g.restore();
}
function birds(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  s: number,
  paint: string,
) {
  g.save();
  g.strokeStyle = paint;
  for (const [dx, dy, r] of [
    [0, 0, 1],
    [-17, 7, 0.64],
    [15, -8, 0.7],
    [28, -4, 0.47],
    [-32, 6, 0.44],
  ]) {
    g.save();
    g.translate(x + dx * s, y + dy * s);
    g.rotate(-0.24 + dy * 0.02);
    g.scale(s * r, s * r);
    g.lineWidth = 1.1;
    g.beginPath();
    g.moveTo(-6, -1.6);
    g.quadraticCurveTo(-2, -2.1, 0, 0.75);
    g.quadraticCurveTo(1.6, -2.4, 5, -3);
    g.stroke();
    g.restore();
  }
  g.restore();
}
function temple(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  s: number,
  paint: string,
) {
  g.save();
  g.translate(x, y);
  g.scale(s, s);
  path(
    g,
    [
      [-4, 1],
      [-2.3, -20],
      [2.3, -20],
      [4, 1],
    ],
    paint,
  );
  for (let i = 0; i < 4; i++) {
    const w = 9 - i * 1.1,
      yy = -5 - i * 4.6;
    g.fillStyle = paint;
    g.beginPath();
    g.moveTo(-w, yy - 1);
    g.quadraticCurveTo(-w * 0.43, yy + 0.3, 0, yy - 4);
    g.quadraticCurveTo(w * 0.43, yy + 0.3, w, yy - 1);
    g.lineTo(w - 1, yy + 0.55);
    g.lineTo(0, yy + 1.6);
    g.lineTo(-w + 1, yy + 0.55);
    g.fill();
  }
  line(g, 0, -20, 0, -27, paint, 0.8);
  dot(g, 0, -25, 1, paint);
  g.restore();
}
export function sky(
  g: CanvasRenderingContext2D,
  w: number,
  h: number,
  random: () => number,
) {
  g.fillStyle = fade(g, 0, h, ['#071423', '#0d2332', '#12303c', '#162e34']);
  g.fillRect(0, 0, w, h);
  g.save();
  g.globalCompositeOperation = 'screen';
  for (let n = 0; n < 45; n++) {
    const x = random() * w,
      y = h * (0.95 - x / w + random() * 0.65 - 0.35);
    glow(g, x, y, 25 + random() * 105, [
      n % 3 ? '#397b7c12' : '#6456850e',
      '#3e7c8000',
    ]);
  }
  const stars = 0.95;
  for (let n = 0; n < w * h * 0.008 * stars; n++) {
    const x = random() * w,
      y = random() * h,
      size = pow(random(), 5) * 0.83 + 0.12;
    g.globalAlpha = 0.15 + random() * 0.68;
    dot(g, x, y, size, n % 5 ? '#c2e2f1' : '#f3bc7d');
  }
  g.globalAlpha = 1;
  for (let n = 0; n < w * h * 0.011 * stars; n++) {
    const x = random() * w,
      y = h * (0.94 - x / w + 0.25 * (random() + random() + random() - 1.5));
    g.globalAlpha = 0.1 + random() * 0.4;
    dot(g, x, y, random() * 0.64, n % 3 ? '#7dd2dd' : '#ffde98');
  }
  g.globalAlpha = 1;
  for (let n = 0; n < 11; n++) {
    let x = random() * w,
      y = random() * h * 0.86;
    for (let a = 0; a < 5; a++) {
      const u = x + (random() - 0.45) * 74,
        v = y + (random() - 0.45) * 56;
      line(g, x, y, u, v, '#b6d9e82f', 0.55);
      dot(g, x, y, random() * 1.1 + 0.4, '#f3ddabbd');
      x = u;
      y = v;
    }
  }
  for (let n = 0; n < 10; n++) {
    const x = random() * w,
      y = random() * h * 0.83;
    glow(g, x, y, 10, ['#ffeaae90', '#ffeaae00']);
    flare(g, x, y, 2 + random() * 4, '#ffe6ae');
  }
  g.restore();
  for (let j = 0; j < 5; j++) {
    const colors = ['#28444b', '#1d3842', '#152f39', '#102831', '#081b24'];
    const edges = [
      '#d8ca9952',
      '#b495728a',
      '#a7b19982',
      '#e3c48c7a',
      '#617a737f',
    ];
    const p = ridge(
      g,
      w,
      h,
      (t) =>
        h *
        (0.86 +
          0.041 * j -
          0.14 * abs(t - 0.5) * 2 +
          0.064 * sin(13 * t + 0.5 * j)),
      12 - j * 0.8,
      colors[j],
      edges[j],
      random,
      26,
    );
    for (let k = 0; k < 34; k++) {
      const [x, y] = p[floor(random() * p.length)];
      if (j > 2) pine(g, x, y + 1, random() * 8 + 2, colors[j], random);
    }
  }
  g.save();
  g.globalAlpha = 0.32;
  for (let j = 0; j < 8; j++)
    ring(g, w * 0.915, h * 0.14, 36 + 29 * j, '#e1c68652', 0.45);
  g.restore();
  const shade = g.createLinearGradient(0, 0, w, 0);
  shade.addColorStop(0, '#00121f0a');
  shade.addColorStop(0.44, '#0b162405');
  shade.addColorStop(0.72, '#0815218c');
  shade.addColorStop(1, '#08132136');
  g.fillStyle = shade;
  g.fillRect(0, 0, w, h);
  grain(g, w, h, random, 0.4);
}
const angles = [-1, 0, 1, -2, NaN, 2, -3, 4, 3];
const trigrams = ['101', '000', '011', '111', '010', '100', '001', '110'];
const palaceTags = ['离', '坤', '兑', '乾', '坎', '艮', '震', '巽'];
function ray(
  g: CanvasRenderingContext2D,
  a: number,
  r: number,
  R: number,
  color: string,
  weight: number,
) {
  line(g, cos(a) * r, sin(a) * r, cos(a) * R, sin(a) * R, color, weight);
}
export function dial(
  g: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  R: number,
  t: number,
  active: number,
  shine: number,
) {
  if (R < 40) return;
  const gold = '#e6c586',
    gold2 = '#ddbb7766',
    teal = '#81c4c3',
    faint = '#87bab23e';
  const spin = 1 - decel(part(t, 0, 0.74)),
    v = decel(part(t, 0.06, 0.5)),
    rise = decel(part(t, 0.24, 0.78));
  const lock = decel(part(t, 0.47, 0.8)),
    dest = (angles[active] * tau) / 8 - Math.PI / 2;
  g.save();
  g.translate(cx, cy);
  g.scale(0.895 + 0.105 * v, 0.895 + 0.105 * v);
  glow(g, 0, 0, R * 1.28, ['#1a69586a', '#123f4735', '#02182000']);
  g.save();
  g.globalAlpha = 0.5 + 0.5 * v;
  g.rotate(-spin * 2.05);
  for (let k = 0; k < 4; k++) {
    g.save();
    g.rotate((k * tau) / 4);
    g.beginPath();
    g.moveTo(R * 0.76, -R * 0.67);
    g.lineTo(R * 0.95, -R * 0.78);
    g.lineTo(R * 0.81, -R * 0.68);
    g.strokeStyle = gold2;
    g.lineWidth = 0.5;
    g.stroke();
    g.restore();
  }
  const plate = g.createRadialGradient(0, -R * 0.2, R * 0.18, 0, 0, R);
  plate.addColorStop(0, '#143946fb');
  plate.addColorStop(0.7, '#0a2432f8');
  plate.addColorStop(0.9, '#12303aee');
  plate.addColorStop(1, '#091923f9');
  dot(g, 0, 0, R * 0.985, plate);
  for (let k = 0; k < 5; k++) {
    const a = 1.14 * k - 0.27;
    ring(
      g,
      0,
      0,
      R * (1.04 + 0.026 * k),
      k % 2 ? faint : gold2,
      0.56,
      a,
      a + 0.42 + 0.125 * k,
    );
    dot(
      g,
      cos(a) * R * (1.04 + 0.026 * k),
      sin(a) * R * (1.04 + 0.026 * k),
      1.7,
      k % 2 ? teal : gold,
    );
  }
  for (const [r, c, weight] of [
    [1.01, gold2, 0.52],
    [0.987, gold, 1],
    [0.969, gold2, 0.85],
    [0.9, gold2, 0.6],
    [0.894, teal, 0.42],
    [0.812, gold2, 0.42],
    [0.687, gold2, 0.72],
    [0.665, gold, 0.65],
  ] as const)
    ring(g, 0, 0, R * r, c, weight);
  for (let i = 0; i < 144; i++) {
    const a = (i * tau) / 144;
    const inner =
      i % 18 === 0 ? 0.884 : i % 6 === 0 ? 0.909 : i % 3 === 0 ? 0.926 : 0.943;
    ray(
      g,
      a,
      R * inner,
      R * 0.968,
      i % 3 === 0 ? gold : '#d3bb879c',
      i % 6 === 0 ? 1.18 : 0.55,
    );
  }
  for (let i = 0; i < 8; i++) {
    const a = (i * tau) / 8 - Math.PI / 2;
    g.save();
    g.rotate(a);
    path(
      g,
      [
        [R * 1.047, 0],
        [R * 0.982, -3.8],
        [R * 0.941, 0],
        [R * 0.982, 3.8],
      ],
      i % 2 ? gold : '#ffdf9d',
    );
    dot(g, R * 0.982, 0, 1.48, '#092232');
    g.restore();
  }
  g.restore();
  g.save();
  g.rotate(spin * 2.3);
  g.globalAlpha = 0.4 + 0.6 * rise;
  for (let i = 0; i < 8; i++) {
    const a = (i * tau) / 8 - Math.PI / 2,
      b = a + tau / 16;
    ray(g, b, R * 0.686, R * 0.893, '#baab898a', 0.7);
    ray(g, b, R * 0.526, R * 0.666, faint, 0.7);
    g.save();
    g.rotate(a + Math.PI / 2);
    const trigram = trigrams[i],
      hot = i === (angles[active] + 8) % 8 && lock > 0.65;
    for (let m = 0; m < 3; m++) {
      const y = -R * (0.776 - 0.032 * m);
      const paint = hot ? '#ffdf8b' : '#d9c194';
      if (trigram[m] === '1') line(g, -R * 0.085, y, R * 0.085, y, paint, 2.05);
      else {
        line(g, -R * 0.085, y, -R * 0.017, y, paint, 2.05);
        line(g, R * 0.017, y, R * 0.085, y, paint, 2.05);
      }
    }
    g.restore();
    const selected = i === (angles[active] + 8) % 8;
    if (selected && lock > 0) {
      g.save();
      g.globalAlpha = lock;
      g.beginPath();
      g.arc(0, 0, R * 0.895, a - tau / 16, a + tau / 16);
      g.arc(0, 0, R * 0.689, a + tau / 16, a - tau / 16, true);
      g.closePath();
      g.fillStyle = '#ffc35b24';
      g.fill();
      ring(g, 0, 0, R * 0.895, '#ffdb86', 1.5, a - tau / 16, a + tau / 16);
      g.restore();
    }
    label(
      g,
      palaceTags[i],
      cos(a) * R * 0.852,
      sin(a) * R * 0.852 + 1,
      max(11.5, min(13, R * 0.088)),
      selected ? '#ffde92' : '#f0dfbc',
    );
    dot(g, cos(b) * R * 0.688, sin(b) * R * 0.688, 1.5, gold);
  }
  g.restore();
  g.save();
  g.rotate(0.95 * spin);
  g.globalAlpha = 0.25 + 0.64 * rise;
  for (let i = 0; i < 8; i++) {
    const a = (i * tau) / 8;
    ray(g, a, 0, R * 0.656, '#84c0b188', 0.46);
    line(
      g,
      cos(a) * R * 0.655,
      sin(a) * R * 0.655,
      cos(a + (tau * 3) / 8) * R * 0.655,
      sin(a + (tau * 3) / 8) * R * 0.655,
      '#efcf8f82',
      0.55,
    );
  }
  ring(g, 0, 0, R * 0.56, faint, 0.5);
  g.restore();
  if (!Number.isFinite(dest)) {
    g.restore();
    return;
  }
  const head = dest - spin * 6.05;
  g.save();
  g.globalCompositeOperation = 'screen';
  const glowPower = 0.7 + min(1, shine) * 0.3;
  g.globalAlpha = min(1, glowPower);
  for (let k = 0; k < 52; k++) {
    const a = head - k * 0.019;
    ring(
      g,
      0,
      0,
      R * 0.985,
      'rgba(248,184,73,' + (1 - k / 52) * 0.82 + ')',
      1.85,
      a - 0.018,
      a,
    );
  }
  const x = cos(head) * R * 0.985,
    y = sin(head) * R * 0.985;
  glow(g, x, y, 16 + shine * 12, ['#ffdb8df0', '#f4ac2f48', '#ffbd5300']);
  flare(g, x, y, 7 + shine * 6, '#fff6d9');
  if (lock > 0) {
    g.globalAlpha = lock * 0.74;
    ray(g, dest, R * 0.45, R * 0.679, '#f2ba61ac', 1);
    glow(g, cos(dest) * R * 0.7, sin(dest) * R * 0.7, 22 + shine * 20, [
      '#ffd38752',
      '#ffbb5500',
    ]);
  }
  if (t < 1 || shine > 0) {
    for (let i = 0; i < 56; i++) {
      const a = i * 2.39996 + spin * 2.1,
        r = R * (0.99 + 0.18 * sin(31 * i + t * 7));
      g.globalAlpha =
        (0.2 + 0.75 * abs(sin(i * 32 + t * 12))) * max(shine, sin(Math.PI * t));
      dot(g, cos(a) * r, sin(a) * r, 0.4 + 0.8 * abs(cos(122 * i)), '#ffda93');
    }
  }
  g.restore();
  g.restore();
}
export function parchment(
  g: CanvasRenderingContext2D,
  w: number,
  h: number,
  dark: boolean,
  random: () => number,
) {
  const paint = fade(
    g,
    0,
    h,
    dark
      ? ['#2a302e', '#292d2c', '#1f2827']
      : ['#f2ead7', '#faf5e9', '#e5dbc5'],
  );
  g.fillStyle = paint;
  g.fillRect(0, 0, w, h);
  g.save();

  const tone = dark
    ? ['#4d5855', '#3a4948', '#263632', '#1a2b29', '#121f1e']
    : ['#d9d7c7', '#c7cbbf', '#a3b1a7', '#607e76', '#3c544c'];
  const pivot = w >= 490 ? 0.075 : 0.095;
  const y0 = h * (w >= 490 ? 0.251 : 0.137);
  dot(g, w * pivot, y0, w >= 490 ? 15 : 10, dark ? '#c55e42' : '#bc4d36');
  for (let i = 0; i < 5; i++) {
    const height = (t: number) =>
      h *
      (0.418 +
        i * 0.115 +
        0.26 * Math.pow(sin(Math.PI * t), 0.8) -
        0.087 * cos(t * 9 + i * 0.77));
    const grad = fade(g, h * (0.29 + 0.113 * i), h * (0.8 + i * 0.09), [
      tone[i] + 'cc',
      tone[i] + '49',
    ]);
    const pts = ridge(
      g,
      w,
      h,
      height,
      9 + i * 1.05,
      grad,
      dark ? '#707f723f' : '#707f7266',
      random,
      34,
    );
    if (i === 2 && w > 440) {
      const [x, y] = pts[floor(pts.length * 0.879)];
      temple(g, x, y, 1.12, dark ? '#6a8179' : '#57746b');
    }
    if (i >= 3) {
      for (let k = 0; k < 80; k++) {
        const j = floor(
          pts.length * (k % 2 === 0 ? random() * 0.3 : 0.7 + random() * 0.3),
        );
        const [x, y] = pts[j];
        pine(
          g,
          x,
          y + 4,
          5 + random() * (i === 3 ? 11 : 19),
          tone[i] + 'ac',
          random,
        );
      }
    }
  }
  for (let i = 0; i < 60; i++) {
    const y = h * (0.72 + random() * 0.3),
      x = w * (0.21 + random() * 0.58);
    line(
      g,
      x,
      y,
      x + random() * 34,
      y + 0.2,
      dark ? '#bbdcd117' : '#fffdf184',
      random() * 1.7,
    );
  }
  g.globalAlpha = 1;
  glow(
    g,
    w * 0.52,
    h * 0.48,
    min(w * 0.51, h * 0.84),
    dark
      ? ['#292e2dee', '#292e2d99', '#292e2d00']
      : ['#f9f5e9ee', '#faf6ea84', '#faf6ea00'],
  );

  birds(
    g,
    w * 0.846,
    h * (w > 470 ? 0.26 : 0.34),
    w > 470 ? 0.95 : 0.58,
    dark ? '#b6c5b7' : '#586258',
  );
  g.globalAlpha = 1;
  grain(g, w, h, random, 0.72);
  g.restore();
}
function bamboo(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  height: number,
  paint: string,
  seed: number,
) {
  const rnd = rng(seed);
  g.save();
  g.translate(x, y);
  g.rotate(-0.22);
  for (let i = 0; i < 6; i++) {
    const top = (-i * height) / 6;
    line(g, 0, top, 0, top - height / 6 + 1.5, paint, 3.5 - i * 0.33);
    if (i < 2) continue;
    const hand = i % 2 ? 1 : -1;
    g.save();
    g.translate(0, top);
    g.scale(hand, 1);
    g.beginPath();
    g.moveTo(0, 0);
    g.quadraticCurveTo(9, -12, 23, -14);
    g.lineWidth = 1;
    g.strokeStyle = paint;
    g.stroke();
    for (let n = 0; n < 7; n++) {
      const k = 0.35 + 0.65 * rnd(),
        dx = k * 22,
        dy = -k * 16;
      const r = -1.44 + rnd() * 2.67,
        len = 9 + 11 * rnd();
      g.save();
      g.translate(dx, dy);
      g.rotate(r);
      g.fillStyle = paint;
      g.beginPath();
      g.moveTo(0, 0);
      g.quadraticCurveTo(len * 0.45, -3, len, 1);
      g.quadraticCurveTo(len * 0.38, 1.8, 0, 0);
      g.fill();
      g.restore();
    }
    g.restore();
  }
  g.restore();
}
export function landscape(
  g: CanvasRenderingContext2D,
  w: number,
  h: number,
  dark: boolean,
  type: number,
  random: () => number,
) {
  const set = dark
    ? [
        ['#313731', '#263d3c', '#8cb4a3', '#3b7773', '#174a4b', '#122b30'],
        ['#393430', '#403b33', '#c99160', '#9f6855', '#633d33', '#3c2a25'],
        ['#373738', '#273844', '#7e9db2', '#56748f', '#284560', '#162c40'],
      ]
    : [
        ['#f7f4e9', '#e7ebe0', '#aac2ae', '#729a8a', '#446e65', '#224a44'],
        ['#fff5e6', '#f4e7d2', '#dbbb9a', '#b78a66', '#956549', '#653f32'],
        ['#f4f3ee', '#e4ecee', '#b0c6ce', '#789baf', '#496c86', '#233e50'],
      ];
  const colors = set[type];
  g.fillStyle = fade(g, 0, h, colors.slice(0, 3));
  g.fillRect(0, 0, w, h);
  g.save();
  const base = h * 0.52;
  if (type !== 2) {
    const x = type === 0 ? w * 0.7 : w * 0.35;
    const y = base + h * (type ? 0.015 : -0.015);
    glow(g, x, y, 48, ['#ffd8a269', '#ffd8a200']);
    dot(g, x, y, min(w * 0.095, 14), type ? '#ed9a63' : '#d26543');
  }

  for (let i = 0; i < 3; i++) {
    const shape = (p: number) =>
      h * (0.59 + 0.118 * i + 0.09 * cos(p * 6.7 + i * 1.14 + type * 1.3));
    const pts = ridge(
      g,
      w,
      h,
      shape,
      5.4,
      fade(g, h * (0.45 + 0.124 * i), h * (0.78 + 0.11 * i), [
        colors[i + 2],
        colors[i + 2] + '30',
      ]),
      colors[i + 2],
      random,
      20,
    );
    if (type === 0 && i === 1) {
      const [x, y] = pts[floor(pts.length * 0.285)];
      temple(g, x, y, min(0.91, w * 0.006), colors[4]);
    }
  }
  if (type === 0) {
    for (let k = 0; k < 24; k++) {
      const p = random();
      pine(
        g,
        w * p,
        h + 6,
        10 + random() * 26 + abs(p - 0.5) * 37,
        colors[5] + 'ca',
        random,
      );
    }
    pine(g, w * 0.84, h + 5, 54, colors[5], random);
    birds(g, w * 0.31, base - 7, min(0.7, w / 230), colors[5]);
  } else if (type === 1) {
    const y = h * 0.79;
    g.fillStyle = fade(g, y, h, [colors[2], colors[4]]);
    g.fillRect(0, y, w, h - y);
    const x = w * 0.56,
      r = min(w * 0.24, 29);
    g.save();
    g.beginPath();
    g.moveTo(-1, y - 6);
    g.bezierCurveTo(x - r, y - 12, x - r * 0.71, y - r - 3, x, y - r - 3);
    g.bezierCurveTo(x + r * 0.73, y - r - 3, x + r, y - 9, w + 1, y - 8);
    g.lineTo(w + 1, y + 4);
    g.lineTo(x + r, y + 4);
    g.arc(x, y + 4, r, 0, Math.PI, true);
    g.lineTo(-1, y + 4);
    g.fillStyle = colors[5];
    g.fill();
    g.restore();
    for (let j = 0; j < 38; j++) {
      const x0 = w * random(),
        y0 = y + random() * h * 0.19 + 4;
      line(g, x0, y0, x0 + w * 0.13 * random(), y0, '#f5dab69c', 0.7);
    }
    birds(g, w * 0.7, base - 5, min(0.66, w / 252), colors[5]);
  } else {
    const a = colors[4],
      b = colors[5];
    birds(g, w * 0.38, base + 2, min(0.71, w / 176), b);
    bamboo(g, w * 0.12, h + 9, h * 0.34, a, 871);
    bamboo(g, w * 0.85, h + 6, h * 0.55, b, 422);
    bamboo(g, w * 0.99, h + 14, h * 0.48, a, 325);
  }
  g.restore();
  grain(g, w, h, random, 1);
}
export function lake(
  g: CanvasRenderingContext2D,
  w: number,
  h: number,
  dark: boolean,
  rand: () => number,
) {
  const wide = w >= 580,
    water = h * 0.74;
  const colors = dark
    ? ['#5c6e67', '#5b7970', '#72a393', '#90b8aa']
    : ['#c3c4b3', '#a4b2a4', '#6b9184', '#2d594f'];
  const sx = w * (wide ? 0.747 : 0.809),
    sy = h * (wide ? 0.315 : 0.424);
  const vermilion = dark ? '#e5886b' : '#ca5837';
  glow(g, sx, sy, 54, [vermilion + '24', vermilion + '00']);
  dot(g, sx, sy, wide ? 15 : 12, vermilion + 'e8');
  g.save();
  g.beginPath();
  g.rect(0, 0, w, water);
  g.clip();
  for (let i = 0; i < 4; i++) {
    const foot = wide ? 0.39 : 0.475;
    const high = (p: number) =>
      h *
      (0.746 -
        (0.108 + 0.038 * (3 - i)) * Math.pow(p, 0.49) -
        (0.15 - 0.012 * i) * cos(p * 10 + i * 0.79) * p +
        0.041 * i);
    const f = (p: number) =>
      water + (high(p) - water) * smooth(part(p, foot, foot + 0.39));
    const ridges = ridge(
      g,
      w,
      h,
      f,
      6 + i * 1.6,
      fade(g, h * 0.39, water, [colors[i] + 'db', colors[i] + '18']),
      colors[i] + '75',
      rand,
      23,
    );
    if (i === 2) {
      const [x, y] = ridges[floor(ridges.length * 0.88)];
      temple(g, x, y, 0.89, colors[3]);
    }
  }
  g.restore();
  g.save();
  const river = fade(g, water - 6, h, [
    colors[1] + '00',
    colors[1] + '27',
    colors[1] + '00',
  ]);
  g.fillStyle = river;
  g.fillRect(0, water - 6, w, h - water + 6);
  for (let i = 0; i < 158; i++) {
    const x = w * rand(),
      y = water + (h - water) * rand() * 0.8;
    line(
      g,
      x,
      y,
      x + 1 + 19 * rand(),
      y + 0.23,
      colors[2] + '37',
      rand() * 0.8,
    );
  }
  for (let i = 0; i < 37; i++) {
    const x = w * (0.035 + rand() * 0.295),
      p = x / w;
    const y = water + (1 - p * 2) * 5;
    pine(
      g,
      x,
      y,
      5 + rand() * (wide ? 11 : 19) * (1 - p * 2.2),
      colors[3] + '94',
      rand,
    );
  }
  line(g, w * 0.022, water + 5, w * 0.34, water + 3, colors[3] + '86', 0.9);
  g.restore();
}
export function boat(
  g: CanvasRenderingContext2D,
  w: number,
  h: number,
  dark: boolean,
  t: number,
) {
  const s = w >= 580 ? 1 : 0.88,
    wide = w >= 580;
  const x = w * ((wide ? 0.53 : 0.42) + decel(t) * 0.153),
    y = h * 0.836 + sin(t * tau) * 1.2;
  const tone = dark ? '#dcc6a3' : '#354d45',
    roof = dark ? '#a7bfb4' : '#8b735c';
  birds(
    g,
    w * ((wide ? 0.563 : 0.695) + t * 0.047),
    h * (wide ? 0.25 : 0.546) - sin(t * Math.PI) * 8,
    wide ? 0.94 : 0.6,
    tone + 'b5',
  );
  g.save();
  g.translate(x, y);
  g.scale(s, s);
  for (let i = 0; i < 5; i++) {
    const l = -42 + i * 11 - sin(i + t * tau) * 3;
    line(
      g,
      l,
      2 + (i % 3) * 1.7,
      l + 20 - ((3 * i) % 5),
      2 + (i % 3) * 1.7,
      tone + '61',
      0.75,
    );
    line(
      g,
      l - 10,
      3 + (i % 2) * 2.4,
      l + 3,
      3 + (i % 2) * 2.4,
      tone + '40',
      0.6,
    );
  }
  g.save();
  g.rotate(sin(t * tau) * 0.014);
  path(
    g,
    [
      [-28, -5],
      [-8, -2],
      [17, -2],
      [26, -7],
      [21, -1],
      [11, 1],
      [-19, 0.5],
    ],
    tone,
  );
  g.beginPath();
  g.moveTo(-9, -3);
  g.quadraticCurveTo(-7, -15, 0, -14);
  g.lineTo(7, -14);
  g.quadraticCurveTo(13, -14, 14, -3);
  g.closePath();
  g.fillStyle = roof;
  g.fill();
  g.beginPath();
  g.moveTo(3, -3);
  g.quadraticCurveTo(4, -12, 8, -12);
  g.quadraticCurveTo(11, -12, 12, -3);
  g.closePath();
  g.fillStyle = tone;
  g.fill();
  line(g, -2, -12, -4, -4, tone + '80', 0.8);
  dot(g, -17, -14, 1.85, tone);
  path(
    g,
    [
      [-22, -14],
      [-17, -18],
      [-12, -14],
    ],
    tone,
  );
  path(
    g,
    [
      [-18, -13],
      [-15, -12],
      [-13, -5],
      [-20, -4],
    ],
    tone,
  );
  line(g, -18, -12, -12, -9, tone, 1.25);
  line(g, -6, -15, -28 + 6 * cos(t * tau), 5, tone, 0.85);
  g.restore();
  g.restore();
}
