import { useEffect, useState } from 'react';
import { money, num } from '../lib/format';
import { goalLeft, MILESTONE_TITLE, weeksLabel } from '../lib/goals';
import { Icon } from '../lib/icons';
import type { Goal } from '../lib/types';

const R = 86;
const LEN = 2 * Math.PI * R;

/**
 * Веха 25/50/75/100%: празднуем результат, а не трату и не число записей. Без конфетти, кольцо — 0,9 с
 * (при «уменьшить движение» — сразу). Сразу показываем следующую веху: после награды усилие обычно падает.
 */
export function Milestone({ goal, value, onClose }: { goal: Goal; value: number; onClose: () => void }) {
  const [drawn, setDrawn] = useState(false);
  useEffect(() => { const t = requestAnimationFrame(() => setDrawn(true)); return () => cancelAnimationFrame(t); }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const done = value >= 100;
  const next = [25, 50, 75, 100].find((m) => m > value) ?? 100;
  const toNext = Math.max(0, (goal.target * next) / 100 - goal.saved);
  const weeks = goal.weekly ? Math.ceil(toNext / goal.weekly) : null;

  return (
    <div className="g-mile" role="dialog" aria-modal="true" aria-label={MILESTONE_TITLE[value]}>
      <div className="in">
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button className="iconbtn" aria-label="Закрыть" onClick={onClose}><Icon name="x" /></button>
        </div>
        <div className="g-ring">
          <svg viewBox="0 0 200 200" aria-hidden="true">
            <circle cx="100" cy="100" r={R} fill="none" stroke="var(--surface-3)" strokeWidth="14" />
            <circle className="arc" cx="100" cy="100" r={R} fill="none" stroke={goal.color} strokeWidth="14" strokeLinecap="round"
              strokeDasharray={LEN} strokeDashoffset={drawn ? LEN * (1 - value / 100) : LEN} />
          </svg>
          <div className="c"><b className="num">{value}%</b><span>{goal.name}</span></div>
        </div>
        <h2>{MILESTONE_TITLE[value]}</h2>
        <p className="num">
          {num(goal.saved)} из {money(goal.target, goal.currency)}.
          {done ? ' Можно тратить на то, ради чего копили.' : goal.ahead !== null && goal.ahead > 0 ? ' Вы идёте быстрее плана.' : ''}
        </p>
        <div className="g-facts">
          {goal.skipsMonthCount > 0 && (
            <div className="g-fact"><span className="cico" style={{ background: 'rgba(16,185,129,.16)', color: '#6EE7B7' }}><Icon name="ban" /></span>
              <span>Отказы от покупок в этом месяце: <b className="num">{goal.skipsMonthCount}</b> на {money(goal.skipsMonth, goal.currency)}</span></div>
          )}
          {!done && (
            <div className="g-fact"><span className="cico" style={{ background: 'rgba(59,130,246,.16)', color: '#93C5FD' }}><Icon name="flag" /></span>
              <span>Следующая веха — <b>{next === 100 ? 'цель' : `${next}%`}</b>, ещё {money(toNext, goal.currency)}{weeks ? ` · ≈ ${weeksLabel(weeks)}` : ''}</span></div>
          )}
          {done && goalLeft(goal) === 0 && (
            <div className="g-fact"><span className="cico" style={{ background: 'rgba(16,185,129,.16)', color: '#6EE7B7' }}><Icon name="check" /></span>
              <span>Цель переедет в «Достигнуто» — там её видно всегда</span></div>
          )}
        </div>
        <button className="btn pri lg full" style={{ marginTop: 22 }} autoFocus onClick={onClose}>Дальше</button>
        {goal.accountType === 'shared' && <p style={{ fontSize: 13 }}>Участники «{goal.accountName}» видят этот прогресс в цели.</p>}
      </div>
    </div>
  );
}
