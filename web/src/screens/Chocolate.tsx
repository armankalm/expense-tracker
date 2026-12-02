import { useRef, useState } from 'react';
import { getPrefs } from '../lib/prefs';

type Outcome = 'yes' | 'no' | 'half' | 'tomorrow';

/** Сектора колеса по кругу, по часовой стрелке от верха */
const SECTORS: Outcome[] = ['yes', 'no', 'half', 'no', 'yes', 'tomorrow', 'no', 'yes'];
const SECTOR = 360 / SECTORS.length;
const COLORS: Record<Outcome, string> = { yes: '#10B981', no: '#EF4444', half: '#F59E0B', tomorrow: '#64748B' };
/** В теме «Имперская Казна» — геральдика: зелень, багрянец, золото, бронза */
const COLORS_IMPERIUM: Record<Outcome, string> = { yes: '#5F8A35', no: '#8E1B1B', half: '#B8901E', tomorrow: '#5A4A32' };
/** Подписи короткие: в секторе 45° длинное слово не помещается */
const LABEL: Record<Outcome, string> = { yes: 'Да', no: 'Нет', half: '½', tomorrow: '⏳' };

const VERDICT: Record<Outcome, [string, string]> = {
  yes: ['Покупайте!', 'Император одобряет рацион шоколада'],
  half: ['Половинку', 'Половину рациона — вторую завтра'],
  no: ['Не сегодня', 'Шоколад отложен. Казна благодарит'],
  tomorrow: ['Спросите завтра', 'Астропаты советуют ждать до утра'],
};

/** Если бюджет месяца кончается — «Да» выпадает реже. Шанс показываем честно. */
function weights(budget: number, spent: number): Record<Outcome, number> {
  if (budget > 0 && spent >= budget) return { yes: 0.1, half: 0.15, no: 0.6, tomorrow: 0.15 };
  if (budget > 0 && spent >= budget * 0.9) return { yes: 0.25, half: 0.2, no: 0.4, tomorrow: 0.15 };
  return { yes: 0.45, half: 0.15, no: 0.3, tomorrow: 0.1 };
}

function pick(w: Record<Outcome, number>): Outcome {
  let r = Math.random();
  for (const k of Object.keys(w) as Outcome[]) {
    r -= w[k];
    if (r <= 0) return k;
  }
  return 'no';
}

const wheelBg = (c: Record<Outcome, string>) =>
  `conic-gradient(${SECTORS.map((o, i) => `${c[o]} ${i * SECTOR}deg ${(i + 1) * SECTOR}deg`).join(', ')})`;

/**
 * Рулетка «Купить шоколадку?» на главной (включается в Счета → Оформление).
 * Исход выбирается заранее с учётом бюджета, колесо докручивается до случайного сектора с этим исходом.
 */
export function Chocolate({ budget, spent, onBuy }: { budget: number; spent: number; onBuy: (half: boolean) => void }) {
  const [angle, setAngle] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const [result, setResult] = useState<Outcome | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const imperium = getPrefs().theme === 'imperium';

  const w = weights(budget, spent);
  const tight = budget > 0 && spent >= budget * 0.9;

  const spin = () => {
    if (spinning) return;
    const outcome = pick(w);
    const options = SECTORS.flatMap((o, i) => (o === outcome ? [i] : []));
    const idx = options[Math.floor(Math.random() * options.length)]!;
    // Стрелка сверху: сектор idx должен встать под неё; ±40% сектора, чтобы не останавливаться ровно по центру
    const jitter = (Math.random() - 0.5) * SECTOR * 0.8;
    const target = 360 - (idx * SECTOR + SECTOR / 2) + jitter;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const base = angle - (angle % 360);
    setAngle(base + (reduce ? 360 : 360 * 5) + target);
    setResult(null);
    setSpinning(true);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { setSpinning(false); setResult(outcome); }, reduce ? 50 : 3200);
  };

  return (
    <section className="card choco" aria-label="Рулетка: купить шоколадку?">
      <div className="choco-wheel">
        <span className="choco-arrow" aria-hidden="true" />
        <div
          className="choco-disc"
          style={{ background: wheelBg(imperium ? COLORS_IMPERIUM : COLORS), transform: `rotate(${angle}deg)` }}
          aria-hidden="true"
        >
          {SECTORS.map((o, i) => (
            <span key={i} style={{ transform: `rotate(${i * SECTOR + SECTOR / 2}deg) translateY(-46px)` }}>{LABEL[o]}</span>
          ))}
        </div>
        <button className="choco-hub" onClick={spin} disabled={spinning} aria-label="Крутить рулетку">🍫</button>
      </div>

      <div className="choco-text" aria-live="polite">
        <b>{imperium ? 'Даровать ли рацион шоколада?' : 'Купить шоколадку?'}</b>
        {result ? (
          <>
            <span className={`choco-verdict ${result}`}>{VERDICT[result][0]}</span>
            {imperium && <small>{VERDICT[result][1]}</small>}
          </>
        ) : (
          <small>
            {spinning ? 'Крутится…' : 'Нажмите на шоколадку в центре'}
            {' · '}шанс «да» {Math.round((w.yes + w.half) * 100)}%{tight ? ', бюджет почти потрачен' : ''}
          </small>
        )}
        {result && (
          <div className="choco-acts">
            {(result === 'yes' || result === 'half') && (
              <button className="btn pri" onClick={() => onBuy(result === 'half')}>Записать трату</button>
            )}
            <button className="btn ghost" onClick={spin}>Ещё раз</button>
          </div>
        )}
      </div>
    </section>
  );
}
