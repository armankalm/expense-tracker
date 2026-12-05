import { useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api';
import { currencySymbol, dayLabel, money, monthName, num, plural, SOURCE_LABEL, time, tint } from '../lib/format';
import { Icon } from '../lib/icons';
import type { Account, Category, Expense, User } from '../lib/types';
import { Avatar } from './Home';

type Period = 'month' | '3m' | 'year' | 'all' | 'custom';

const PERIODS: { id: Period; label: string }[] = [
  { id: 'month', label: 'Месяц' },
  { id: '3m', label: '3 месяца' },
  { id: 'year', label: 'Год' },
  { id: 'all', label: 'Всё время' },
  { id: 'custom', label: 'Свой период' },
];

const FALLBACK: Category = { id: '', slug: 'other', name: 'Другое', icon: 'more', color: '#64748B', keywords: [], ownerId: null, accountId: null };

const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const parseDay = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(y!, m! - 1, d!); };

/** Границы периода [from, to) в локальном времени; month — месяц, выбранный в отчёте */
function range(period: Period, month: Date, custom: { from: string; to: string }) {
  const y = month.getFullYear(), m = month.getMonth();
  const end = new Date(y, m + 1, 1);
  if (period === 'month') return { from: new Date(y, m, 1), to: end };
  if (period === '3m') return { from: new Date(y, m - 2, 1), to: end };
  if (period === 'year') return { from: new Date(y, m - 11, 1), to: end };
  if (period === 'all') return { from: new Date(2000, 0, 1), to: new Date(Date.now() + 864e5) };
  const f = parseDay(custom.from), t = parseDay(custom.to);
  return { from: f, to: new Date(t.getFullYear(), t.getMonth(), t.getDate() + 1) };
}

type Props = {
  me: User;
  account: Account;
  month: Date;
  categories: Category[];
  /** null — все категории (например, открыли участника из «Кто тратил») */
  categoryId: string | null;
  initialWho?: string | null;
  /** Меняется после правки траты — перечитать список */
  rev: number;
  onBack: () => void;
  onEdit: (e: Expense) => void;
};

/** Все траты одной категории с фильтром по периоду и тому, кто платил */
export function CategoryReport({ me, account, month, categories, categoryId, initialWho, rev, onBack, onEdit }: Props) {
  const shared = account.type === 'shared' && account.members.length > 1;
  const cat = categoryId ? categories.find((c) => c.id === categoryId) ?? FALLBACK : null;
  const catOf = (id: string) => categories.find((c) => c.id === id) ?? FALLBACK;
  const member = (id: string) => account.members.find((x) => x.id === id);
  const sym = currencySymbol(account.currency);

  const [period, setPeriod] = useState<Period>('month');
  const [custom, setCustom] = useState(() => ({ from: isoDay(new Date(month.getFullYear(), month.getMonth(), 1)), to: isoDay(new Date()) }));
  const [who, setWho] = useState<string | null>(initialWho ?? null);
  const [items, setItems] = useState<Expense[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { from, to } = range(period, month, custom);
  const fromIso = from.toISOString(), toIso = to.toISOString();
  const badRange = period === 'custom' && !(from < to);

  useEffect(() => {
    if (badRange) return;
    let alive = true;
    setItems(null);
    setError(null);
    const query: Record<string, string> = { accountId: account.id, from: fromIso, to: toIso };
    if (categoryId) query.categoryId = categoryId;
    if (who) query.paidBy = who;
    api<{ expenses: Expense[] }>('/expenses', { query })
      // фильтруем и на клиенте — на случай старого сервера без этих параметров
      .then((r) => alive && setItems(r.expenses.filter((e) => (!categoryId || e.categoryId === categoryId) && (!who || e.paidBy === who))))
      .catch((e: Error) => alive && setError(e.message));
    return () => { alive = false; };
  }, [account.id, categoryId, who, fromIso, toIso, badRange, rev]);

  const stats = useMemo(() => {
    const list = items ?? [];
    const total = list.reduce((s, e) => s + e.amount, 0);
    const biggest = list.reduce<Expense | null>((b, e) => (!b || e.amount > b.amount ? e : b), null);
    // по месяцам — для периода длиннее месяца
    const months = new Map<string, number>();
    for (const e of list) {
      const d = new Date(e.spentAt);
      const k = `${d.getFullYear()}-${String(d.getMonth()).padStart(2, '0')}`;
      months.set(k, (months.get(k) ?? 0) + e.amount);
    }
    // где тратили: заметка или магазин
    const places = new Map<string, { n: number; v: number }>();
    for (const e of list) {
      const k = (e.merchant || e.note || '').trim();
      if (!k) continue;
      const p = places.get(k) ?? { n: 0, v: 0 };
      p.n++; p.v += e.amount;
      places.set(k, p);
    }
    const top = [...places.entries()].sort((a, b) => b[1].v - a[1].v).slice(0, 5);
    const byWho = new Map<string, number>();
    for (const e of list) byWho.set(e.paidBy, (byWho.get(e.paidBy) ?? 0) + e.amount);
    return { total, count: list.length, biggest, months, top, byWho };
  }, [items]);

  // столбики по месяцам периода (включая пустые)
  const monthBars = useMemo(() => {
    if (!items?.length || period === 'month') return [];
    // «всё время» — с месяца самой ранней траты (список отсортирован по убыванию даты)
    const first = period === 'all' ? new Date(items.at(-1)!.spentAt) : from;
    const start = new Date(first.getFullYear(), first.getMonth(), 1);
    const bars: { key: string; label: string; v: number }[] = [];
    for (let d = start; d < to && bars.length < 36; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
      const key = `${d.getFullYear()}-${String(d.getMonth()).padStart(2, '0')}`;
      bars.push({ key, label: monthName(d).slice(0, 3), v: stats.months.get(key) ?? 0 });
    }
    return bars.length > 1 ? bars : [];
  }, [period, items, stats.months, fromIso, toIso]); // eslint-disable-line react-hooks/exhaustive-deps

  const byDay = useMemo(() => {
    const groups: { label: string; items: Expense[]; sum: number }[] = [];
    for (const e of items ?? []) {
      const d = new Date(e.spentAt);
      const label = d.getFullYear() !== new Date().getFullYear() ? `${dayLabel(e.spentAt)} ${d.getFullYear()}` : dayLabel(e.spentAt);
      const g = groups.at(-1);
      if (g?.label === label) { g.items.push(e); g.sum += e.amount; } else groups.push({ label, items: [e], sum: e.amount });
    }
    return groups;
  }, [items]);

  const days = Math.max(1, Math.round((Math.min(to.getTime(), Date.now()) - from.getTime()) / 864e5));
  const barMax = Math.max(1, ...monthBars.map((b) => b.v));
  const avgMonth = monthBars.length ? stats.total / monthBars.length : 0;
  const title = cat ? cat.name : who ? (member(who)?.id === me.id ? 'Ваши траты' : `Траты: ${member(who)?.firstName ?? ''}`) : 'Все траты';

  return (
    <main className="view">
      <button className="back" onClick={onBack}><Icon name="chevL" size={18} /> Отчёт</button>
      <header className="topbar" style={{ marginTop: 0 }}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', minWidth: 0 }}>
          {cat && <span className="aico" style={{ background: tint(cat.color, 0.2), color: cat.color }}><Icon name={cat.icon} size={20} /></span>}
          <div style={{ minWidth: 0 }}>
            <small className="muted" style={{ fontSize: 12, fontWeight: 600, display: 'block' }}>{account.name}</small>
            <h2 className="ell">{title}</h2>
          </div>
        </div>
        <span className="num" style={{ fontWeight: 800 }}>{items ? money(stats.total, account.currency) : '…'}</span>
      </header>

      <div className="minichips" role="group" aria-label="Период" style={{ marginTop: 0 }}>
        {PERIODS.map((p) => (
          <button key={p.id} aria-pressed={period === p.id} onClick={() => setPeriod(p.id)}>
            {p.id === 'month' ? monthName(month) : p.label}
          </button>
        ))}
      </div>
      {period === 'custom' && (
        <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
          <label style={{ flex: 1 }}><span className="lb">С</span>
            <input className="field" type="date" value={custom.from} max={custom.to} onChange={(e) => e.target.value && setCustom((c) => ({ ...c, from: e.target.value }))} />
          </label>
          <label style={{ flex: 1 }}><span className="lb">По</span>
            <input className="field" type="date" value={custom.to} min={custom.from} onChange={(e) => e.target.value && setCustom((c) => ({ ...c, to: e.target.value }))} />
          </label>
        </div>
      )}

      {shared && (
        <div className="minichips" role="group" aria-label="Кто тратил">
          <button aria-pressed={!who} onClick={() => setWho(null)}>Все</button>
          {account.members.map((m) => (
            <button key={m.id} aria-pressed={who === m.id} onClick={() => setWho(m.id)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Avatar name={m.firstName} color={m.color} className="xs" />{m.id === me.id ? 'Вы' : m.firstName}
            </button>
          ))}
        </div>
      )}

      {error && <p className="qerr" role="alert">{error}</p>}
      {badRange && <p className="qerr" role="alert">Начало периода позже конца</p>}

      {items && items.length > 0 && (
        <div className="card" style={{ marginTop: 12 }}>
          <div className="kpis">
            <div><span>Трат</span><b className="num">{stats.count}</b></div>
            <div><span>Средний чек</span><b className="num">{money(stats.total / stats.count, account.currency)}</b></div>
            <div><span>{monthBars.length ? 'В месяц' : 'В день'}</span><b className="num">{money(monthBars.length ? avgMonth : stats.total / days, account.currency)}</b></div>
          </div>
          {stats.biggest && (
            <p className="muted" style={{ fontSize: 12.5, marginTop: 10 }}>
              Самая крупная — {money(stats.biggest.amount, account.currency)}
              {(stats.biggest.note || stats.biggest.merchant) ? ` «${stats.biggest.note || stats.biggest.merchant}»` : ''}, {dayLabel(stats.biggest.spentAt).toLowerCase()}
            </p>
          )}

          {monthBars.length > 0 && (
            <div className="mbars" aria-label="По месяцам">
              {monthBars.map((b) => (
                <div key={b.key} title={`${b.label}: ${money(b.v, account.currency)}`}>
                  <i style={{ height: `${Math.max(2, (b.v / barMax) * 100)}%`, background: cat?.color ?? account.color, opacity: b.v ? 1 : 0.25 }} />
                  <span>{b.label}</span>
                </div>
              ))}
            </div>
          )}

          {shared && !who && stats.byWho.size > 1 && (
            <div style={{ marginTop: 10 }}>
              {account.members.filter((m) => stats.byWho.get(m.id)).map((m) => {
                const v = stats.byWho.get(m.id)!;
                return (
                  <div key={m.id} className="brow">
                    <div className="nm"><span className="av xs" style={{ background: m.color }}>{m.firstName[0]}</span><span className="ell">{m.id === me.id ? 'Вы' : m.firstName}</span></div>
                    <div className="tr"><i style={{ width: `${(v / stats.total) * 100}%`, background: m.color }} /></div>
                    <div className="v num">{Math.round((v / stats.total) * 100)}%</div>
                  </div>
                );
              })}
            </div>
          )}

          {stats.top.length > 1 && (
            <>
              <div className="pk-sec">Где чаще всего</div>
              {stats.top.map(([name, p]) => (
                <div key={name} className="toprow">
                  <span className="ell">{name}</span>
                  <small className="muted">{p.n} {plural(p.n, 'раз', 'раза', 'раз')}</small>
                  <b className="num">{money(p.v, account.currency)}</b>
                </div>
              ))}
            </>
          )}
        </div>
      )}

      {items === null && !error && !badRange && <p className="muted" style={{ margin: '24px 4px' }}>Загружаем…</p>}
      {items && items.length === 0 && (
        <div className="empty"><b>Трат нет</b>За выбранный период {who ? 'у этого участника ' : ''}ничего не найдено.</div>
      )}

      {byDay.map((g) => (
        <section key={g.label}>
          <div className="sec"><h3>{g.label}</h3><span className="num">{money(g.sum, account.currency)}</span></div>
          <div className="list">
            {g.items.map((e) => {
              const c = catOf(e.categoryId);
              const w = member(e.paidBy);
              const whoName = w ? (w.id === me.id ? 'Вы' : w.firstName) : '';
              return (
                <button key={e.id} className="row" onClick={() => onEdit(e)} aria-label={`${whoName ? whoName + ': ' : ''}${num(e.amount)} ${sym}, ${c.name}`}>
                  <span className="cico" style={{ background: tint(c.color, 0.16), color: c.color }}>
                    <Icon name={c.icon} />
                    {shared && w && <Avatar name={whoName} color={w.color} />}
                  </span>
                  <span className="t">
                    <b>{e.note || e.merchant || c.name}</b>
                    <span>
                      {shared && whoName ? `${whoName} · ` : ''}{!cat ? `${c.name} · ` : ''}{time(e.spentAt)}
                      <span className="src">{SOURCE_LABEL[e.source]}</span>
                    </span>
                  </span>
                  <span className="amt num">−{money(e.amount, account.currency)}</span>
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </main>
  );
}
