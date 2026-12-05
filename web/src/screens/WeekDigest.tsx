import { useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api';
import { money, monthName, plural, tint } from '../lib/format';
import { Icon } from '../lib/icons';
import type { Account, Category, Expense, User } from '../lib/types';

const DAY = 864e5;
const WEEK = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const FALLBACK: Category = { id: '', slug: 'other', name: 'Другое', icon: 'more', color: '#64748B', keywords: [], ownerId: null, accountId: null };

/** Понедельник 00:00 недели со сдвигом offset (0 — текущая, −1 — прошлая) */
const monday = (offset: number) => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + offset * 7);
  return d;
};
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const short = (d: Date) => d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }).replace('.', '');

type Props = {
  me: User;
  account: Account;
  categories: Category[];
  /** −1 — прошлая неделя (из push в понедельник), 0 — текущая */
  initialOffset: number;
  inboxCount: number;
  onBack: () => void;
  onOpenCategory: (id: string) => void;
  onOpenInbox: () => void;
};

/** Итоги недели: сумма и сравнение, темп к бюджету, главное изменение, дни, категории */
export function WeekDigest({ me, account, categories, initialOffset, inboxCount, onBack, onOpenCategory, onOpenInbox }: Props) {
  const [offset, setOffset] = useState(initialOffset);
  const [items, setItems] = useState<Expense[] | null>(null);
  const shared = account.type === 'shared' && account.members.length > 1;
  const cat = (id: string) => categories.find((c) => c.id === id) ?? FALLBACK;

  const start = monday(offset);
  const end = addDays(start, 7);
  // 12 недель истории — для «обычной» недели; заодно покрывает начало месяца для темпа бюджета
  const histFrom = addDays(start, -84);
  const startKey = start.getTime();

  useEffect(() => {
    let alive = true;
    setItems(null);
    api<{ expenses: Expense[] }>('/expenses', { query: { accountId: account.id, from: histFrom.toISOString(), to: end.toISOString() } })
      .then((r) => alive && setItems(r.expenses))
      .catch(() => alive && setItems([]));
    return () => { alive = false; };
  }, [account.id, startKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const d = useMemo(() => {
    const list = items ?? [];
    const t = (e: Expense) => new Date(e.spentAt).getTime();
    const week = list.filter((e) => t(e) >= start.getTime() && t(e) < end.getTime());
    const prevStart = addDays(start, -7).getTime();
    const prev = list.filter((e) => t(e) >= prevStart && t(e) < start.getTime());
    const hist = list.filter((e) => t(e) < start.getTime());
    const sum = (l: Expense[]) => l.reduce((s, e) => s + e.amount, 0);

    // сколько недель истории реально есть (с первой траты), не больше 12
    const first = hist.length ? Math.min(...hist.map(t)) : null;
    const histWeeks = first === null ? 0 : Math.min(12, Math.ceil((start.getTime() - first) / (7 * DAY)));

    const byCat = (l: Expense[]) => {
      const m = new Map<string, { v: number; n: number }>();
      for (const e of l) { const x = m.get(e.categoryId) ?? { v: 0, n: 0 }; x.v += e.amount; x.n++; m.set(e.categoryId, x); }
      return m;
    };
    const cw = byCat(week), cp = byCat(prev), ch = byCat(hist);
    const cats = [...cw.entries()].map(([id, x]) => ({ id, ...x, prev: cp.get(id)?.v ?? 0 })).sort((a, b) => b.v - a.v);

    // главное изменение: категория, сильнее всего превысившая свою обычную неделю
    let spike: { id: string; v: number; n: number; avg: number; avgN: number } | null = null;
    if (histWeeks >= 3) {
      for (const c of cats) {
        const h = ch.get(c.id);
        const avg = (h?.v ?? 0) / histWeeks, avgN = (h?.n ?? 0) / histWeeks;
        if (c.v > avg * 1.3 && c.v - avg > (spike ? spike.v - spike.avg : 0)) spike = { id: c.id, v: c.v, n: c.n, avg, avgN };
      }
    }

    const days = WEEK.map(() => 0);
    for (const e of week) days[(new Date(e.spentAt).getDay() + 6) % 7]! += e.amount;

    const whoSums = new Map<string, number>();
    for (const e of week) whoSums.set(e.paidBy, (whoSums.get(e.paidBy) ?? 0) + e.amount);

    // темп бюджета: только для текущей недели
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    const monthSpent = sum(list.filter((e) => t(e) >= monthStart));
    const dim = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    const monthPart = (now.getDate() - 1 + now.getHours() / 24) / dim;

    return {
      total: sum(week), prevTotal: sum(prev), avg: histWeeks ? sum(hist.filter((e) => t(e) >= addDays(start, -histWeeks * 7).getTime())) / histWeeks : 0,
      count: week.length, cats, spike, days, whoSums,
      biggest: week.reduce<Expense | null>((b, e) => (!b || e.amount > b.amount ? e : b), null),
      monthSpent, monthPart, histWeeks,
    };
  }, [items, startKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const label = offset === 0 ? 'Эта неделя' : offset === -1 ? 'Прошлая неделя' : `${short(start)} – ${short(addDays(end, -1))}`;
  const dayMax = Math.max(1, ...d.days);
  const peakDay = d.days.indexOf(Math.max(...d.days));
  const budgetPct = account.budget ? d.monthSpent / account.budget : 0;
  const cur = account.currency;

  return (
    <main className="view">
      <button className="back" onClick={onBack}><Icon name="chevL" size={18} /> Отчёт</button>
      <header className="topbar" style={{ marginTop: 0 }}>
        <div style={{ minWidth: 0 }}>
          <small className="muted" style={{ fontSize: 12, fontWeight: 600, display: 'block' }}>{account.name} · {short(start)} – {short(addDays(end, -1))}</small>
          <h2>{label}</h2>
        </div>
        <div className="mnav wk">
          <button aria-label="Неделей раньше" onClick={() => setOffset(offset - 1)}><Icon name="chevL" size={18} /></button>
          <button aria-label="Неделей позже" disabled={offset >= 0} onClick={() => setOffset(offset + 1)}><Icon name="chevR" size={18} /></button>
        </div>
      </header>

      {items === null ? <p className="muted" style={{ margin: '24px 4px' }}>Считаем…</p> : d.count === 0 ? (
        <div className="empty"><b>За неделю трат нет</b>{offset === 0 ? 'Неделя только началась — загляните позже.' : 'Ничего не записано в этом счёте.'}</div>
      ) : (
        <>
          <div className="card fc">
            <span className="lbl">{d.count} {plural(d.count, 'трата', 'траты', 'трат')}</span>
            <b className="num">{money(d.total, cur)}</b>
            {d.prevTotal > 0 && <span className="muted">неделей раньше — {money(d.prevTotal, cur)} <Delta now={d.total} was={d.prevTotal} /></span>}
            {d.histWeeks >= 3 && <span className="muted">обычная неделя — ≈ {money(d.avg, cur)}</span>}
          </div>

          {offset === 0 && account.budget > 0 && (
            <div className={`inote ${budgetPct > d.monthPart + 0.05 ? 'warn' : ''}`} style={{ marginBottom: 12 }}>
              <Icon name={budgetPct > d.monthPart + 0.05 ? 'alert' : 'check'} size={16} />
              <span>В {monthName(new Date(), 'prep')} потрачено <b>{Math.round(budgetPct * 100)}%</b> бюджета, а прошло {Math.round(d.monthPart * 100)}% месяца
                {budgetPct > d.monthPart + 0.05 ? ' — тратим быстрее плана.' : ' — идём в темпе.'}</span>
            </div>
          )}

          {d.spike && (
            <button className="card spike" onClick={() => onOpenCategory(d.spike!.id)}>
              <span className="aico" style={{ background: tint(cat(d.spike.id).color, 0.2), color: cat(d.spike.id).color }}><Icon name={cat(d.spike.id).icon} size={18} /></span>
              <span className="t">
                <b>{cat(d.spike.id).name}: {money(d.spike.v, cur)} за неделю</b>
                <span>Обычно ≈ {money(d.spike.avg, cur)}{d.spike.n > Math.round(d.spike.avgN) ? ` · ${d.spike.n} ${plural(d.spike.n, 'раз', 'раза', 'раз')} вместо ~${Math.max(1, Math.round(d.spike.avgN))}` : ''}</span>
              </span>
              <Icon name="chevR" size={16} />
            </button>
          )}

          <div className="sec"><h3>По дням</h3><span>больше всего — {WEEK[peakDay]!.toLowerCase()}</span></div>
          <div className="card">
            <div className="mbars" style={{ marginTop: 0 }}>
              {d.days.map((v, i) => (
                <div key={i} title={`${WEEK[i]}: ${money(v, cur)}`}>
                  <i style={{ height: `${Math.max(2, (v / dayMax) * 100)}%`, background: account.color, opacity: v ? (i === peakDay ? 1 : 0.55) : 0.2 }} />
                  <span>{WEEK[i]}</span>
                </div>
              ))}
            </div>
            {d.biggest && (
              <p className="muted" style={{ fontSize: 12.5, marginTop: 10 }}>
                Самая крупная — {money(d.biggest.amount, cur)}{(d.biggest.note || d.biggest.merchant) ? ` «${d.biggest.note || d.biggest.merchant}»` : ` (${cat(d.biggest.categoryId).name})`}
              </p>
            )}
          </div>

          <div className="sec"><h3>Категории</h3><span>к прошлой неделе</span></div>
          <div className="card">
            {d.cats.slice(0, 6).map((c) => {
              const k = cat(c.id);
              return (
                <button key={c.id} className="brow tap" onClick={() => onOpenCategory(c.id)} aria-label={`${k.name}: ${money(c.v, cur)}`}>
                  <div className="nm"><span style={{ color: k.color, display: 'flex' }}><Icon name={k.icon} size={18} /></span><span className="ell">{k.name}</span></div>
                  <div className="tr"><i style={{ width: `${(c.v / d.cats[0]!.v) * 100}%`, background: k.color }} /></div>
                  <div className="v num">{money(c.v, cur)}<Delta now={c.v} was={c.prev} /></div>
                  <span className="go"><Icon name="chevR" size={16} /></span>
                </button>
              );
            })}
          </div>

          {shared && d.whoSums.size > 0 && (
            <>
              <div className="sec"><h3>Кто тратил</h3></div>
              <div className="card">
                {account.members.filter((m) => d.whoSums.get(m.id)).map((m) => {
                  const v = d.whoSums.get(m.id)!;
                  return (
                    <div key={m.id} className="brow">
                      <div className="nm"><span className="av xs" style={{ background: m.color }}>{m.firstName[0]}</span><span className="ell">{m.id === me.id ? 'Вы' : m.firstName}</span></div>
                      <div className="tr"><i style={{ width: `${(v / d.total) * 100}%`, background: m.color }} /></div>
                      <div className="v num">{money(v, cur)}</div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </>
      )}

      {inboxCount > 0 && (
        <button className="inboxcta" style={{ marginTop: 14, width: '100%', textAlign: 'left' }} onClick={onOpenInbox}>
          <span className="ic"><Icon name="inbox" /></span>
          <span className="t"><b>{inboxCount} {plural(inboxCount, 'трата ждёт', 'траты ждут', 'трат ждут')} проверки</b><span>Не попадут в итоги, пока не подтвердите</span></span>
        </button>
      )}
    </main>
  );
}

function Delta({ now, was }: { now: number; was: number }) {
  if (!was) return null;
  const p = Math.round(((now - was) / was) * 100);
  if (p === 0) return <small className="dlt">= 0%</small>;
  return <small className={`dlt ${p > 0 ? 'up' : 'down'}`}>{p > 0 ? '+' : '−'}{Math.abs(p)}% {p > 0 ? '↑' : '↓'}</small>;
}
