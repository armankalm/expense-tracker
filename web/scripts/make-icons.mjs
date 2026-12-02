// Генерирует PNG-иконки PWA без зависимостей: node scripts/make-icons.mjs
// Рисунок: градиентный фон как в hero-карточке + белый кошелёк.
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const out = new URL('../public/', import.meta.url);

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};
function png(size, rgba) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// SDF скруглённого прямоугольника: центр (cx,cy), полуразмеры (hw,hh), радиус r
const sdRect = (x, y, cx, cy, hw, hh, r) => {
  const qx = Math.abs(x - cx) - hw + r, qy = Math.abs(y - cy) - hh + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
};
const mix = (a, b, t) => a + (b - a) * t;
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const C1 = hex('#1E40AF'), C2 = hex('#0F766E');

/** Координаты 0..1. bgRadius — скругление фона (0 для maskable/apple), scale — размер рисунка */
function sample(x, y, { bgRadius, scale }) {
  const bg = sdRect(x, y, 0.5, 0.5, 0.5, 0.5, bgRadius);
  if (bg > 0) return [0, 0, 0, 0];
  const t = Math.min(1, Math.max(0, (x + y) / 2));
  let col = [mix(C1[0], C2[0], t), mix(C1[1], C2[1], t), mix(C1[2], C2[2], t)];
  // в системе координат рисунка
  const u = (x - 0.5) / scale + 0.5, v = (y - 0.5) / scale + 0.5;
  const stroke = 0.055;
  const body = Math.abs(sdRect(u, v, 0.5, 0.54, 0.3, 0.22, 0.07)) - stroke / 2; // корпус кошелька (контур)
  const flap = sdRect(u, v, 0.68, 0.54, 0.13, 0.085, 0.05); // клапан справа
  const flapRing = Math.abs(flap) - stroke / 2;
  const dot = Math.hypot(u - 0.66, v - 0.54) - 0.03; // кнопка
  const top = Math.abs(sdRect(u, v, 0.46, 0.3, 0.22, 0.04, 0.04)) - stroke / 2; // верхняя полоска
  const topClip = v > 0.32 ? 1 : 0;
  const ink = Math.min(body, flap < 0 ? 1 : flapRing, dot, topClip ? 1 : top);
  if (ink < 0) col = [255, 255, 255];
  return [...col, 255];
}

function render(size, opts) {
  const buf = Buffer.alloc(size * size * 4);
  const ss = 4; // сглаживание суперсэмплингом
  for (let py = 0; py < size; py++) for (let px = 0; px < size; px++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let sy = 0; sy < ss; sy++) for (let sx = 0; sx < ss; sx++) {
      const [cr, cg, cb, ca] = sample((px + (sx + 0.5) / ss) / size, (py + (sy + 0.5) / ss) / size, opts);
      r += cr * ca; g += cg * ca; b += cb * ca; a += ca;
    }
    const i = (py * size + px) * 4;
    buf[i] = a ? r / a : 0; buf[i + 1] = a ? g / a : 0; buf[i + 2] = a ? b / a : 0; buf[i + 3] = a / (ss * ss);
  }
  return png(size, buf);
}

writeFileSync(new URL('icon-192.png', out), render(192, { bgRadius: 0.22, scale: 1 }));
writeFileSync(new URL('icon-512.png', out), render(512, { bgRadius: 0.22, scale: 1 }));
// maskable: фон во весь квадрат, рисунок в безопасной зоне (~80%)
writeFileSync(new URL('icon-maskable-512.png', out), render(512, { bgRadius: 0, scale: 0.75 }));
// iOS сам скругляет углы и не любит прозрачность
writeFileSync(new URL('apple-touch-icon.png', out), render(180, { bgRadius: 0, scale: 0.9 }));
console.log('icons written to public/');
