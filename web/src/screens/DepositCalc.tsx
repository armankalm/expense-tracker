import { useMemo, useState } from 'react';
import { addMonths, type Capitalization, type ContributionFreq, daysBetween, type DepositPoint, effectiveRate, requiredContribution, simulate } from '../lib/compound';
import { money, num } from '../lib/format';
import { deadlineLabel, monthsFromNow, parseRate, pctLabel } from '../lib/goals';
import { Icon } from '../lib/icons';
import type { Goal } from '../lib/types';

const CAPS: { key: Capitalization; label: string }[] = [
  { key: 'daily', label: 'День' }, { key: 'monthly', label: 'Месяц' }, { key: 'quarterly', label: 'Квартал' }, { key: 'yearly', label: 'Год' },
];
const FREQS: { key: ContributionFreq; label: string }[] = [
  { key: 'weekly', label: 'Раз в неделю' }, { key: 'monthly', label: 'Раз в месяц' }, { key: 'none', label: 'Без пополнений' },
];
const TERMS = [6, 12, 24, 36, 60];
const termLabel = (m: number) => (m < 12 ? `${m} мес` : m === 12 ? '1 год' : m < 60 ? `${m / 12} года` : `${m / 12} лет`);

const MONTHS_SHORT = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const monthShort = (day: string) => { const [y, m] = day.split('-').map(Number) as [number, number]; return `${MONTHS_SHORT[m - 1]} ${String(y).slice(2)}`; };
const compact = (n: number) => (n >= 1e6 ? `${(n / 1e6).toLocaleString('ru-RU', { maximumFractionDigits: 1 })} млн` : n >= 1e3 ? `${Math.round(n / 1e3)} тыс` : String(Math.round(n)));
const today = () => monthsFromNow(0);
const digits = (s: string) => Number(s.replace(/\D/g, '').slice(0, 12) || 0);

/** Цвета серий проверены валидатором палитры на поверхности #141C2F: взносы — синий, проценты — зелёный */
const C_CONTRIB = '#3B82F6';
const C_INTEREST = '#10B981';

export type DepositSettings = { rate: number | null; capitalization: Capitalization; reinvest: boolean; taxPct: number };

type Props = {
  /** Открыт из цели: стартовая сумма, срок и цель подставляются, параметры можно сохранить в цель */
  goal?: Goal;
  currency: string;
  onBack: () => void;
  onApply?: (s: DepositSettings) => Promise<void>;
};

/**
 * Калькулятор сложного процента: начальная сумма, пополнения (раз в неделю/месяц), ставка, срок,
 * капитализация (ежедневно…раз в год), реинвестирование или выплата процентов, налог.
 * Итог, взносы, проценты, эффективная ставка, сколько пополнять для цели, график и таблица по месяцам.
 */
export function DepositCalc({ goal, currency, onBack, onApply }: Props) {
  const [start, setStart] = useState(goal ? Math.round(goal.saved) : 1_000_000);
  const [freq, setFreq] = useState<ContributionFreq>(goal?.deadline ? 'weekly' : 'monthly');
  const [contribution, setContribution] = useState(goal?.weekly ?? (goal ? 0 : 50_000));
  const [rateText, setRateText] = useState(goal?.rate ? String(goal.rate).replace('.', ',') : '14');
  const [term, setTerm] = useState<'goal' | number>(goal?.deadline ? 'goal' : 12);
  const [cap, setCap] = useState<Capitalization>(goal?.capitalization ?? 'monthly');
  const [reinvest, setReinvest] = useState(goal?.reinvest ?? true);
  const [taxText, setTaxText] = useState(goal?.taxPct ? String(goal.taxPct) : '0');
  const [table, setTable] = useState(false);
  const [hover, setHover] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  const rate = parseRate(rateText) ?? 0;
  const taxPct = parseRate(taxText) ?? 0;
  const from = today();
  const end = term === 'goal' && goal?.deadline ? goal.deadline : addMonths(from, term === 'goal' ? 12 : term);
  const days = Math.max(1, daysBetween(from, end));
  const params = { start, contribution: freq === 'none' ? 0 : contribution, freq, rate, capitalization: cap, reinvest, taxPct, days, from };

  const res = useMemo(() => simulate(params, true), [JSON.stringify(params)]); // eslint-disable-line react-hooks/exhaustive-deps
  const eff = effectiveRate(params);
  const need = goal && freq !== 'none' ? requiredContribution(params, goal.target) : null;
  const gain = res.contributed > 0 ? (res.interest / res.contributed) * 100 : 0;
  const freqWord = freq === 'weekly' ? 'в неделю' : 'в месяц';

  // Не больше ~24 столбиков: длинный срок показываем по кварталам или годам
  const bars = useMemo(() => {
    const s = res.series;
    const step = s.length > 48 ? 12 : s.length > 24 ? 3 : 1;
    return s.filter((_, i) => (i + 1) % step === 0 || i === s.length - 1);
  }, [res.series]);

  return (
    <main className="view">
      <header className="topbar">
        <button className="iconbtn" aria-label="Назад" onClick={onBack}><Icon name="chevL" /></button>
        <h2 style={{ flex: 1, fontSize: 20 }}>Калькулятор вклада</h2>
      </header>

      <section className="card dc-result" aria-live="polite">
        <span className="dc-lbl">Будет к {deadlineLabel(end)}</span>
        <b className="dc-total num">{money(res.total, currency)}</b>
        <div className="dc-split num">
          <span><i style={{ background: C_CONTRIB }} />Ваши взносы <b>{money(res.contributed, currency)}</b></span>
          <span><i style={{ background: C_INTEREST }} />Проценты <b>+{money(res.interest, currency)}</b>{gain > 0 && <small> · +{pctLabel(Math.round(gain * 10) / 10)}</small>}</span>
        </div>
        <p className="dc-eff">Эффективная ставка {pctLabel(Math.round(eff * 100) / 100)} годовых{reinvest ? '' : ' · проценты выплачиваются, считаются в итог'}{taxPct ? ` · после налога ${pctLabel(taxPct)}` : ''}</p>
        {goal && (
          <p className="dc-goal">
            {res.total >= goal.target
              ? <><Icon name="check" size={16} /> Хватит на «{goal.name}» ({money(goal.target, currency)})</>
              : <><Icon name="flag" size={16} /> До «{goal.name}» не хватит {money(goal.target - res.total, currency)}</>}
            {need !== null && need > 0 && <><br />Чтобы успеть, пополняйте по {money(need, currency)} {freqWord}
              {need !== contribution && <button type="button" className="seclink" onClick={() => setContribution(need)}>Подставить</button>}</>}
          </p>
        )}
      </section>

      {bars.length > 1 && (
        <section className="card dc-chart" aria-label="Рост вклада по месяцам">
          <div className="dc-legend" aria-hidden="true">
            <span><i style={{ background: C_CONTRIB }} />Взносы</span>
            <span><i style={{ background: C_INTEREST }} />Проценты</span>
          </div>
          <BarChart bars={bars} currency={currency} hover={hover} setHover={setHover} />
        </section>
      )}

      <form className="form" onSubmit={(e) => e.preventDefault()} style={{ marginTop: 16 }}>
        <label><span>Сейчас на вкладе</span>
          <div className="g-money"><input className="field num" inputMode="numeric" value={start ? num(start) : ''} placeholder="0" onChange={(e) => setStart(digits(e.target.value))} /><i>₸</i></div>
        </label>
        <div>
          <span className="lb">Пополнение</span>
          <div className="seg" role="group" aria-label="Как часто пополнять">
            {FREQS.map((f) => <button type="button" key={f.key} aria-pressed={freq === f.key} onClick={() => setFreq(f.key)}>{f.label}</button>)}
          </div>
          {freq !== 'none' && (
            <div className="g-money" style={{ marginTop: 8 }}>
              <input className="field num" inputMode="numeric" aria-label="Сумма пополнения" value={contribution ? num(contribution) : ''} placeholder="0" onChange={(e) => setContribution(digits(e.target.value))} /><i>₸</i>
            </div>
          )}
        </div>
        <div className="dc-row">
          <label><span>Ставка, % годовых</span><input className="field num" inputMode="decimal" value={rateText} onChange={(e) => setRateText(e.target.value.replace(/[^\d.,]/g, '').slice(0, 6))} /></label>
          <label><span>Налог с процентов, %</span><input className="field num" inputMode="decimal" value={taxText} onChange={(e) => setTaxText(e.target.value.replace(/[^\d.,]/g, '').slice(0, 5))} /></label>
        </div>
        <div>
          <span className="lb">Срок</span>
          <div className="g-chips" role="group" aria-label="Срок">
            {goal?.deadline && <button type="button" className="g-chip" aria-pressed={term === 'goal'} onClick={() => setTerm('goal')}>До {deadlineLabel(goal.deadline)}</button>}
            {TERMS.map((m) => <button type="button" key={m} className="g-chip" aria-pressed={term === m} onClick={() => setTerm(m)}>{termLabel(m)}</button>)}
          </div>
        </div>
        <div>
          <span className="lb">Капитализация процентов</span>
          <div className="seg" role="group" aria-label="Капитализация">
            {CAPS.map((c) => <button type="button" key={c.key} aria-pressed={cap === c.key} onClick={() => setCap(c.key)}>{c.label}</button>)}
          </div>
        </div>
        <button type="button" className="g-switch" role="switch" aria-checked={reinvest} onClick={() => setReinvest(!reinvest)}>
          <span><b>Реинвестировать проценты</b><small>{reinvest ? 'Проценты прибавляются к вкладу — сложный процент' : 'Проценты выплачиваются на карту — простой процент'}</small></span>
          <span className="g-tg" aria-hidden="true" />
        </button>

        {goal && onApply && (
          <button type="button" className="btn pri lg full" disabled={saving} onClick={async () => {
            setSaving(true);
            try { await onApply({ rate: rate || null, capitalization: cap, reinvest, taxPct }); } finally { setSaving(false); }
          }}>
            <Icon name="check" size={18} /> Сохранить ставку в цель
          </button>
        )}
        <p className="g-hint"><Icon name="alert" size={16} /><span>Расчёт ориентировочный: проценты начисляются каждый день на остаток, капитализация и ежемесячные пополнения — в день начала месяца вклада. Точные условия — в договоре банка. Это не финансовая рекомендация.</span></p>
      </form>

      {res.series.length > 0 && (
        <>
          <div className="sec">
            <h3>По месяцам</h3>
            <button className="seclink" onClick={() => setTable(!table)} aria-expanded={table}>{table ? 'Скрыть' : 'Показать таблицу'}</button>
          </div>
          {table && (
            <div className="card dc-table-wrap">
              <table className="dc-table num">
                <thead><tr><th>Месяц</th><th>Взносы</th><th>Проценты</th><th>Итого</th></tr></thead>
                <tbody>
                  {res.series.map((p) => (
                    <tr key={p.date}><td>{monthShort(p.date)}</td><td>{num(p.contributed)}</td><td>+{num(p.interest)}</td><td>{num(p.total)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </main>
  );
}

/**
 * Столбики «взносы + проценты» нарастающим итогом. Тонкие столбики, скругление 4px сверху, 2px зазор между
 * сегментами, три линии сетки. Касание/наведение — подсказка с суммами (и таблица ниже как текстовая версия).
 */
function BarChart({ bars, currency, hover, setHover }: { bars: DepositPoint[]; currency: string; hover: number | null; setHover: (i: number | null) => void }) {
  const W = 320, H = 168, top = 8, bottom = 22, left = 44, right = 4;
  const max = Math.max(...bars.map((b) => b.total)) || 1;
  const nice = (() => { const p = 10 ** Math.floor(Math.log10(max)); const s = [1, 2, 2.5, 5, 10].find((k) => k * p * 3 >= max) ?? 10; return s * p; })();
  const yMax = nice * 3;
  const y = (v: number) => top + (H - top - bottom) * (1 - v / yMax);
  const slot = (W - left - right) / bars.length;
  const bw = Math.max(3, Math.min(18, slot * 0.62));
  const h = hover !== null ? bars[hover] : null;
  const labelIdx = new Set([0, Math.floor((bars.length - 1) / 2), bars.length - 1]);

  return (
    <div className="dc-plot">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Рост вклада: ${bars.length} точек, от ${money(bars[0]!.total, currency)} до ${money(bars.at(-1)!.total, currency)}`}
        onMouseLeave={() => setHover(null)}>
        {[0, 1, 2, 3].map((k) => (
          <g key={k}>
            <line x1={left} x2={W - right} y1={y(nice * k)} y2={y(nice * k)} stroke="rgba(255,255,255,.08)" strokeWidth="1" />
            <text x={left - 6} y={y(nice * k) + 3.5} textAnchor="end" className="dc-axis">{compact(nice * k)}</text>
          </g>
        ))}
        {bars.map((b, i) => {
          const x = left + slot * i + (slot - bw) / 2;
          const yc = y(b.contributed), yt = y(b.total);
          const gap = b.interest > 0 && yc - yt > 3 ? 2 : 0;
          const dim = hover !== null && hover !== i;
          return (
            <g key={b.date} opacity={dim ? 0.45 : 1}>
              <path d={roundTop(x, yc, bw, y(0) - yc, b.interest > 0 && gap ? 0 : 4)} fill={C_CONTRIB} />
              {b.interest > 0 && yc - yt - gap > 0.5 && <path d={roundTop(x, yt, bw, yc - yt - gap, 4)} fill={C_INTEREST} />}
              {labelIdx.has(i) && <text x={x + bw / 2} y={H - 6} textAnchor="middle" className="dc-axis">{monthShort(b.date)}</text>}
              {/* зона касания шире столбика; касание на телефоне = «наведение» + клик, поэтому клик только показывает */}
              <rect x={left + slot * i} y={top} width={slot} height={H - top - bottom} fill="transparent"
                onMouseEnter={() => setHover(i)} onClick={() => setHover(i)} />
            </g>
          );
        })}
      </svg>
      {h && (
        <div className="dc-tip num" style={{ left: `${Math.min(70, Math.max(30, ((left + slot * (hover! + 0.5)) / W) * 100))}%` }}>
          <b>{monthShort(h.date)}</b>
          <span><i style={{ background: C_CONTRIB }} />Взносы {money(h.contributed, currency)}</span>
          <span><i style={{ background: C_INTEREST }} />Проценты +{money(h.interest, currency)}</span>
          <span>Итого {money(h.total, currency)}</span>
        </div>
      )}
    </div>
  );
}

/** Прямоугольник со скруглёнными верхними углами */
function roundTop(x: number, yTop: number, w: number, h: number, r: number) {
  if (h <= 0) return '';
  const rr = Math.min(r, w / 2, h);
  return `M${x},${yTop + h}V${yTop + rr}Q${x},${yTop} ${x + rr},${yTop}H${x + w - rr}Q${x + w},${yTop} ${x + w},${yTop + rr}V${yTop + h}Z`;
}
