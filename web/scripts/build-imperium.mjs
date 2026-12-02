/**
 * Собирает тему «Имперская Казна» (src/themes/imperium.gen.css):
 *  1. базовые стили приложения перекрашиваются палитрой темы (как build.py мокапа);
 *  2. сверху кладутся правила темы из src/themes/imperium.css;
 *  3. всё ограничивается селектором :root[data-theme="imperium"], чтобы тема включалась атрибутом.
 * Запускается перед dev и build (predev/prebuild), результат не коммитим.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postcss from 'postcss';

const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const read = (f) => readFileSync(join(src, f), 'utf8');

// Палитра мокапа (mockup/warhammer40k/build/build.py): синий → золото и багрянец, сланец → обожжённая бронза
const PALETTE = [
  ['#0B1220', '#0B0907'], ['#141C2F', '#17120E'], ['#1C2640', '#211A14'], ['#243152', '#2E241A'], ['#060A14', '#050403'],
  ['#111A2C', '#120E0B'], ['#0A1222', '#0D0A08'],
  ['rgba(11,18,32,', 'rgba(11,9,7,'], ['rgba(2,6,16,', 'rgba(4,3,2,'], ['rgba(30,41,64,', 'rgba(34,26,20,'],
  ['#F1F5F9', '#EDE3CC'], ['#A3B1C6', '#B5A88C'], ['#7B8AA3', '#8A7D65'],
  ['#3B82F6', '#C9A227'], ['#2563EB', '#8E1B1B'], ['#60A5FA', '#D4AF37'], ['#93C5FD', '#E2C77A'], ['#1D4ED8', '#7A1414'],
  ['#1E40AF', '#6A1212'], ['#1E3A8A', '#5A0F0F'],
  ['rgba(59,130,246,', 'rgba(201,162,39,'], ['rgba(37,99,235,', 'rgba(142,27,27,'], ['rgba(147,197,253,', 'rgba(226,199,122,'],
  ['#10B981', '#7BAF4A'], ['rgba(16,185,129,', 'rgba(123,175,74,'], ['#6EE7B7', '#A9D27C'], ['#A7F3D0', '#B9DB98'],
  ['#F59E0B', '#D98E1E'], ['#FCD34D', '#F0C75E'], ['rgba(245,158,11,', 'rgba(217,142,30,'],
  ['#DBEAFE', '#E8DCC0'], ['#F87171', '#D9483B'], ['#FCA5A5', '#E8877C'], ['#FDBA74', '#E2C77A'],
  ['rgba(249,115,22,', 'rgba(201,162,39,'], ['#475569', '#5A4A32'], ['#0F766E', '#3A2A0A'],
];

let base = read('styles.css') + '\n' + read('screens.css');
for (const [a, b] of PALETTE) base = base.split(a).join(b).split(a.toLowerCase()).join(b);

const ROOT = ':root[data-theme="imperium"]';
const scope = (sel) => {
  const s = sel.trim();
  if (s === ':root' || s === 'html') return ROOT;
  if (/^(html|body|#root)\b/.test(s)) return `${ROOT} ${s.replace(/^html\s*/, '')}`.trim();
  return `${ROOT} ${s}`;
};

// @keyframes и @font-face в базовых стилях уже есть — в копию их не берём
const baseRoot = postcss.parse(base);
baseRoot.walkAtRules(/^(-webkit-)?keyframes$|^font-face$/i, (r) => r.remove());

const root = postcss.parse(`${baseRoot.toString()}
/* ===== тема ===== */
${read('themes/imperium.css')}`);
root.walkRules((rule) => {
  if (rule.parent?.type === 'atrule' && /keyframes$/i.test(rule.parent.name)) return;
  rule.selectors = rule.selectors.map(scope);
});
const out = root.toString();

writeFileSync(join(src, 'themes/imperium.gen.css'), `/* Сгенерировано scripts/build-imperium.mjs — не править руками */\n${out}`);
console.log('imperium theme:', (out.length / 1024).toFixed(1), 'KiB');
