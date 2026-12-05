import { Fragment, useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api';
import { money, monthName, plural, tint } from '../lib/format';
import { Icon } from '../lib/icons';
import type { Account, Category, Expense } from '../lib/types';
import { membersLabel } from './AccountPicker';

type Props = {
  account: Account;
  accounts: Account[];
  month: Date;
  expenses: Expense[];
  categories: Category[];
  onPickAccount: (id: string) => void;
  /** Открыть все траты категории (или участника — categoryId = null) */
  onOpen: (categoryId: string | null, who: string | null) => void;
  onOpenWeek: () => void;
};

/** Отчёт за месяц: по категориям или «кто тратил» (для общих счетов) и итоги по всем счетам */
export function Report({ account, accounts, month, expenses, categories, onPickAccount, onOpen, onOpenWeek }: Props) {
  const shared = account.type === 'shared' && account.members.length > 1;
  const [mode, setMode] = useState<'cat' | 'who'>('cat');
  const by = shared ? mode : 'cat';
  const total = expenses.reduce((s, e) => s + e.amount, 0);

  const rows = useMemo(() => {
    const sums = new Map<string, number>();
    for (const e of expenses) {
      const k = by === 'cat' ? e.categoryId : e.paidBy;
      sums.set(k, (sums.get(k) ?? 0) + e.amount);
    }
    if (by === 'who') {
      return account.members.map((m) => ({ id: m.id, name: m.firstName, color: m.color, icon: null as string | null, v: sums.get(m.id) ?? 0 }))
        .sort((a, b) => b.v - a.v);
    }
    return [...sums.entries()].map(([id, v]) => {
      const c = categories.find((x) => x.id === id);
      return { id, name: c?.name ?? 'Другое', color: c?.color ?? '#64748B', icon: c?.icon ?? 'more', v };
    }).sort((a, b) => b.v - a.v);
  }, [expenses, by, account.members, categories]);
  const max = Math.max(1, ...rows.map((r) => r.v));
  const monthLabel = monthName(month).toLowerCase();

  // Два предыдущих месяца: для сравнения «к прошлому месяцу» и тепловой карты (3 месяца вместе с текущим)
  const [past, setPast] = useState<Expense[] | null>(null);
  useEffect(() => {
    let alive = true;
    setPast(null);
    const from = new Date(month.getFullYear(), month.getMonth() - 2, 1).toISOString();
    const to = new Date(month.getFullYear(), month.getMonth(), 1).toISOString();
    api<{ expenses: Expense[] }>('/expenses', { query: { accountId: account.id, from, to } })
      .then((r) => alive && setPast(r.expenses))
      .catch(() => alive && setPast([]));
    return () => { alive = false; };
  }, [account.id, month.getFullYear(), month.getMonth()]); // eslint-disable-line react-hooks/exhaustive-deps

  const prevMonth = new Date(month.getFullYear(), month.getMonth() - 1, 1);
  const prev = useMemo(() => {
    const sums = new Map<string, number>();
    let all = 0;
    for (const e of past ?? []) {
      const d = new Date(e.spentAt);
      if (d.getMonth() !== prevMonth.getMonth() || d.getFullYear() !== prevMonth.getFullYear()) continue;
      const k = by === 'cat' ? e.categoryId : e.paidBy;
      sums.set(k, (sums.get(k) ?? 0) + e.amount);
      all += e.amount;
    }
    return { sums, all };
  }, [past, by]); // eslint-disable-line react-hooks/exhaustive-deps

  // Прогноз на конец месяца по текущему темпу — только для текущего месяца
  const now = new Date();
  const isCurrent = month.getFullYear() === now.getFullYear() && month.getMonth() === now.getMonth();
  const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const elapsed = now.getDate() - 1 + (now.getHours() * 60 + now.getMinutes()) / 1440;
  const forecast = isCurrent && total > 0 && now.getDate() >= 3 ? (total / elapsed) * daysInMonth : null;

  // Тепловая карта: день недели × время суток за 3 месяца
  const heat = useMemo(() => {
    const grid = SLOTS.map(() => new Array<number>(7).fill(0));
    let n = 0;
    for (const e of [...expenses, ...(past ?? [])]) {
      const d = new Date(e.spentAt);
      const slot = SLOTS.findIndex((s) => s.has(d.getHours()));
      grid[slot]![(d.getDay() + 6) % 7] += e.amount;
      n++;
    }
    const peak = Math.max(0, ...grid.flat());
    let best = { slot: 0, day: 0 };
    grid.forEach((row, si) => row.forEach((v, di) => { if (v > grid[best.slot]![best.day]!) best = { slot: si, day: di }; }));
    return { grid, peak, n, best };
  }, [expenses, past]);

  return (
    <main className="view">
      <header className="topbar">
        <div>
          <small className="muted" style={{ fontSize: 12, fontWeight: 600, display: 'block' }}>{account.name}</small>
          <h2>{monthName(month)}{month.getFullYear() !== new Date().getFullYear() ? ` ${month.getFullYear()}` : ''}</h2>
        </div>
        <span className="num" style={{ fontWeight: 800 }}>{money(total, account.currency)}</span>
      </header>

      {shared && (
        <div className="seg" role="group" aria-label="Разрез" style={{ marginBottom: 12 }}>
          <button aria-pressed={mode === 'cat'} onClick={() => setMode('cat')}>По категориям</button>
          <button aria-pressed={mode === 'who'} onClick={() => setMode('who')}>Кто тратил</button>
        </div>
      )}

      <button className="card wkcard" onClick={onOpenWeek}>
        <span className="aico" style={{ background: tint(account.color, 0.2), color: account.color }}><Icon name="chart" size={18} /></span>
        <span className="t"><b>Итоги недели</b><span>Сравнение с прошлой неделей, дни, что выросло</span></span>
        <Icon name="chevR" size={16} />
      </button>

      {(forecast || (past && prev.all > 0)) && (
        <div className="card fc">
          {forecast ? (
            <>
              <span className="lbl">Прогноз к {daysInMonth}-му по текущему темпу</span>
              <b className="num">≈ {money(Math.round(forecast / 1000) * 1000, account.currency)}</b>
              {account.budget > 0 && (
                <span className={forecast > account.budget ? 'bad' : 'good'}>
                  бюджет {money(account.budget, account.currency)} — {forecast > account.budget
                    ? `перерасход ≈ ${money(forecast - account.budget, account.currency)}`
                    : `останется ≈ ${money(account.budget - forecast, account.currency)}`}
                </span>
              )}
              {prev.all > 0 && <span className="muted">в {monthName(prevMonth, 'prep')} — {money(prev.all, account.currency)}</span>}
            </>
          ) : (
            <>
              <span className="lbl">Месяц к прошлому</span>
              <b className="num">{money(total, account.currency)} <Delta now={total} was={prev.all} /></b>
              <span className="muted">в {monthName(prevMonth, 'prep')} — {money(prev.all, account.currency)}</span>
            </>
          )}
        </div>
      )}

      {rows.length && total ? (
        <div className="card">
          {rows.map((r) => (
            <button key={r.id} className="brow tap" aria-label={`${r.name}: ${money(r.v, account.currency)} — все траты`}
              onClick={() => (by === 'cat' ? onOpen(r.id, null) : onOpen(null, r.id))}>
              <div className="nm">
                {r.icon
                  ? <span style={{ color: r.color, display: 'flex' }}><Icon name={r.icon} size={18} /></span>
                  : <span className="av xs" style={{ background: r.color }}>{r.name[0]}</span>}
                <span className="ell">{r.name}</span>
              </div>
              <div className="tr"><i style={{ width: `${(r.v / max) * 100}%`, background: r.color }} /></div>
              <div className="v num">{money(r.v, account.currency)}{past && <Delta now={r.v} was={prev.sums.get(r.id) ?? 0} />}</div>
              <span className="go"><Icon name="chevR" size={16} /></span>
            </button>
          ))}
          {by === 'cat' && rows.length > 1 && (
            <p className="muted" style={{ fontSize: 12.5, marginTop: 8 }}>
              Больше всего — «{rows[0]!.name}»: {Math.round((rows[0]!.v / total) * 100)}% трат за {monthLabel}.
            </p>
          )}
        </div>
      ) : (
        <div className="empty"><b>Нет трат за {monthLabel}</b>Добавьте первую — и здесь появится разбивка.</div>
      )}

      {heat.n >= 10 && (
        <>
          <div className="sec"><h3>Когда тратим</h3><span>за 3 месяца</span></div>
          <div className="card">
            <div className="heat" role="table" aria-label="Траты по дням недели и времени суток">
              <span />
              {WEEK.map((d) => <span key={d} className="hd">{d}</span>)}
              {SLOTS.map((s, si) => (
                <Fragment key={s.name}>
                  <span className="rl">{s.name}</span>
                  {heat.grid[si]!.map((v, di) => (
                    <i key={di} title={`${WEEK[di]}, ${s.name.toLowerCase()}: ${money(v, account.currency)}`}
                      style={{ background: v ? tint(account.color, 0.12 + 0.88 * (v / heat.peak)) : undefined }} />
                  ))}
                </Fragment>
              ))}
            </div>
            <p className="muted" style={{ fontSize: 12.5, marginTop: 10 }}>
              Больше всего тратите {WEEK_FULL[heat.best.day]} {SLOTS[heat.best.slot]!.when}.
            </p>
          </div>
        </>
      )}

      <div className="sec"><h3>Все счета</h3><span>за {monthLabel}</span></div>
      <div className="list">
        {accounts.map((a) => (
          <button key={a.id} className="arow" aria-current={a.id === account.id} onClick={() => onPickAccount(a.id)}>
            <span className="aico" style={{ background: tint(a.color, 0.2), color: a.color }}><Icon name={a.icon} size={18} /></span>
            <span className="t"><b>{a.name}</b><span>{membersLabel(a)}{a.budget ? ` · ${Math.round((a.spent / a.budget) * 100)}% бюджета` : ''}</span></span>
            <b className="num" style={{ fontSize: 14 }}>{money(a.spent, a.currency)}</b>
          </button>
        ))}
      </div>
      <p className="muted" style={{ fontSize: 12, margin: '10px 2px' }}>
        {accounts.length} {plural(accounts.length, 'счёт', 'счёта', 'счетов')} · во «Входящих» неподтверждённые траты не учитываются
      </p>
    </main>
  );
}

const WEEK = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const WEEK_FULL = ['в понедельник', 'во вторник', 'в среду', 'в четверг', 'в пятницу', 'в субботу', 'в воскресенье'];
const hours = (a: number, b: number) => new Set(Array.from({ length: (b - a + 24) % 24 }, (_, i) => (a + i) % 24));
const SLOTS = [
  { name: 'Утро', when: 'утром', has: (h: number) => hours(6, 12).has(h) },
  { name: 'День', when: 'днём', has: (h: number) => hours(12, 17).has(h) },
  { name: 'Вечер', when: 'вечером', has: (h: number) => hours(17, 22).has(h) },
  { name: 'Ночь', when: 'ночью', has: (h: number) => hours(22, 6).has(h) },
];

/** «+18% ↑» к прошлому месяцу: рост — красным, снижение — зелёным */
function Delta({ now, was }: { now: number; was: number }) {
  if (!was) return null;
  const pct = Math.round(((now - was) / was) * 100);
  if (pct === 0) return <small className="dlt">= 0%</small>;
  return <small className={`dlt ${pct > 0 ? 'up' : 'down'}`}>{pct > 0 ? '+' : '−'}{Math.abs(pct)}% {pct > 0 ? '↑' : '↓'}</small>;
}
