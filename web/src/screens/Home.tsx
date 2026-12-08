import { useMemo, useState } from 'react';
import { currencySymbol, dayLabel, money, monthName, num, plural, SOURCE_LABEL, time, tint } from '../lib/format';
import { GameIcon, Icon } from '../lib/icons';
import { getPrefs } from '../lib/prefs';
import { tt } from '../lib/themed';
import { isAchieved } from '../lib/goals';
import type { Account, Category, Expense, Goal, User, Week } from '../lib/types';
import { GoalCard, goalSub } from './Goals';
import { Chocolate } from './Chocolate';
import { InstallHint } from './InstallHint';
import { WeekDays } from './WeekDays';

type Props = {
  me: User;
  account: Account;
  accountsCount: number;
  month: Date;
  setMonth: (d: Date) => void;
  expenses: Expense[];
  categories: Category[];
  inboxCount: number;
  onOpenPicker: () => void;
  onOpenReminders: () => void;
  onOpenInbox: () => void;
  onConfirmAll: () => void;
  onEdit: (e: Expense) => void;
  /** Быстрая строка «кофе 1200»: вернуть текст ошибки или null */
  onQuickAdd: (text: string) => Promise<string | null>;
  /** Рулетка «Купить шоколадку?» (Счета → Оформление) */
  chocolate: boolean;
  onBuyChocolate: (half: boolean) => void;
  /** Закрытые дни недели; null — ещё не загрузились или нет сети */
  week: Week | null;
  weekBusy: boolean;
  onNoSpend: () => void;
  onAdd: () => void;
  /** Все цели; на главной — ближайшая цель этого счёта */
  goals: Goal[];
  goalsLoaded: boolean;
  onOpenGoal: (id: string) => void;
  onOpenGoals: () => void;
};

export const Avatar = ({ name, color, className }: { name: string; color: string; className?: string }) => (
  <span className={`av ${className ?? ''}`} style={{ background: color }} title={name}>{name[0]?.toUpperCase()}</span>
);

const FALLBACK_CAT: Category = { id: '', slug: 'other', name: 'Другое', icon: 'more', color: '#64748B', keywords: [], ownerId: null, accountId: null };

export function Home(p: Props) {
  const { me, account, month, expenses, categories } = p;
  const imperium = getPrefs().theme === 'imperium';
  const cat = (id: string) => categories.find((c) => c.id === id) ?? FALLBACK_CAT;
  const member = (id: string) => account.members.find((m) => m.id === id);
  const shared = account.type === 'shared';
  const total = expenses.reduce((s, e) => s + e.amount, 0);
  const now = new Date();
  const isCurrentMonth = month.getFullYear() === now.getFullYear() && month.getMonth() === now.getMonth();
  const shiftMonth = (d: number) => p.setMonth(new Date(month.getFullYear(), month.getMonth() + d, 1));
  const pendingCount = expenses.filter((e) => e.pending).length;
  const sym = currencySymbol(account.currency);

  const left = account.budget - total;
  const daysLeft = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate() - now.getDate() + 1;
  // «Можно сегодня»: остаток на утро делим на оставшиеся дни и вычитаем уже потраченное сегодня. Цели не участвуют.
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const spentToday = expenses.filter((e) => new Date(e.spentAt).getTime() >= dayStart).reduce((s, e) => s + e.amount, 0);
  const canToday = (account.budget - (total - spentToday)) / daysLeft - spentToday;
  const nearest = p.goals.find((g) => g.accountId === account.id && !isAchieved(g));
  const pct = account.budget ? Math.min(100, (total / account.budget) * 100) : 0;

  const [quick, setQuick] = useState('');
  const [quickErr, setQuickErr] = useState<string | null>(null);

  const byDay = useMemo(() => {
    const groups: { label: string; items: Expense[]; sum: number }[] = [];
    for (const e of expenses) {
      const label = dayLabel(e.spentAt);
      const g = groups.at(-1);
      if (g?.label === label) { g.items.push(e); g.sum += e.amount; } else groups.push({ label, items: [e], sum: e.amount });
    }
    return groups;
  }, [expenses]);

  const submitQuick = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!quick.trim()) return;
    const err = await p.onQuickAdd(quick);
    setQuickErr(err);
    if (!err) setQuick('');
  };

  return (
    <main className="view">
      <header className="topbar">
        <button className="acct" onClick={p.onOpenPicker} aria-haspopup="dialog" aria-label={`Счёт: ${account.name}. Сменить счёт`}>
          <div style={{ minWidth: 0, textAlign: 'left' }}>
            <small>{shared ? 'Общий счёт' : 'Личный счёт'} · {p.accountsCount} {plural(p.accountsCount, 'счёт', 'счёта', 'счетов')}</small>
            <span>{account.name}</span>
          </div>
          <Icon name="chevD" size={18} />
        </button>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          {shared
            ? <div className="avs" aria-label={`Участники: ${account.members.map((m) => m.firstName).join(', ')}`}>
                {account.members.slice(0, 4).map((m) => <Avatar key={m.id} name={m.firstName} color={m.color} />)}
              </div>
            : <span className="pill" style={{ minHeight: 30 }}><Icon name="lock" size={14} /> Только вы</span>}
          <button className="iconbtn" aria-label="Напоминания" onClick={p.onOpenReminders}><Icon name="bell" /></button>
        </div>
      </header>

      <div className={imperium ? 'home-hero-wrap' : undefined}>
      <section className="card hero" style={{ background: imperium
        ? `radial-gradient(120% 90% at 85% 0%, ${tint(account.color, 0.55)} 0%, transparent 60%), linear-gradient(160deg, ${tint(account.color, 0.35)}, #120c08 75%)`
        : `linear-gradient(135deg, ${tint(account.color, 0.55)} 0%, ${tint(account.color, 0.22)} 100%), #141C2F` }}>
        {imperium && <span className="aquila" aria-hidden="true"><GameIcon name="eagle-emblem" size={190} /></span>}
        <div className="head">
          <span className="lbl">{imperium ? `${tt('spent')} ${monthName(month)}` : `${tt('spent')} ${monthName(month, 'prep')}`}{month.getFullYear() !== now.getFullYear() ? ` ${month.getFullYear()}` : ''}</span>
          <div className="mnav">
            <button aria-label="Прошлый месяц" onClick={() => shiftMonth(-1)}><Icon name="chevL" size={18} /></button>
            <button aria-label="Следующий месяц" disabled={isCurrentMonth} onClick={() => shiftMonth(1)}><Icon name="chevR" size={18} /></button>
          </div>
        </div>
        <div className="sum num">{num(total)} <small>{account.budget ? `из ${num(account.budget)} ${sym}` : `${sym} · без лимита`}</small></div>
        {account.budget > 0 && (
          <>
            <div className="bar" role="progressbar" aria-label="Бюджет месяца" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
              <i className={left < 0 ? 'over' : ''} style={{ width: `${pct}%` }} />
            </div>
            {/* Текущий месяц — одно число на сегодня: «остаток месяца» подталкивает тратить в конце периода */}
            {isCurrentMonth && left >= 0
              ? (
                <div className={`todaynum ${canToday < 0 ? 'over' : ''}`}>
                  <span>{canToday >= 0 ? 'Можно тратить сегодня' : 'Сегодня сверх плана на'}</span>
                  <b className="num">{money(Math.abs(canToday), account.currency)}</b>
                </div>
              )
              : (
                <div className="meta num">
                  <span>{left < 0 ? `Перерасход ${money(-left, account.currency)}` : `Осталось ${money(left, account.currency)}`}</span>
                </div>
              )}
          </>
        )}
        <div className={`sync ${pendingCount ? 'wait' : ''}`}>
          <Icon name="cloud" size={16} />
          {pendingCount
            ? `${pendingCount} ${plural(pendingCount, 'трата ждёт', 'траты ждут', 'трат ждут')} сети`
            : shared ? `Синхронизировано · ${account.members.length} ${plural(account.members.length, 'участник', 'участника', 'участников')}` : 'Синхронизировано между вашими устройствами'}
        </div>
      </section>
      {/* печать чистоты под героем — только в теме «Имперская Казна» */}
      {imperium && (
        <span className="purity" aria-hidden="true">
          <span className="wax"><GameIcon name="wax-seal" size={44} /></span>
          <span className="rib"><i /><i /></span>
        </span>
      )}
      </div>

      {isCurrentMonth && p.week && <WeekDays week={p.week} busy={p.weekBusy} onNoSpend={p.onNoSpend} onAdd={p.onAdd} />}

      {isCurrentMonth && p.goalsLoaded && (nearest
        ? (
          <section>
            <div className="sec"><h3>Ближайшая цель</h3><button className="seclink" onClick={p.onOpenGoals}>Все цели</button></div>
            <GoalCard g={nearest} onOpen={() => p.onOpenGoal(nearest.id)} foot={<>
              <span>Не купили в {monthName(now, 'prep')}: <b className="num">{money(nearest.skipsMonth, nearest.currency)}</b></span>
              <span>{shared ? <span className="g-tag">{account.name}</span> : goalSub(nearest)}</span>
            </>} />
          </section>
        )
        : (
          <button className="g-cta" onClick={p.onOpenGoals}>
            <span className="cico" style={{ background: 'rgba(16,185,129,.16)', color: '#6EE7B7' }}><Icon name="target" /></span>
            <span className="t"><b>На что копите?</b><span>{shared ? `Общая цель «${account.name}» — видят и пополняют все участники` : 'Поставьте цель — учёт начнёт к ней вести'}</span></span>
            <Icon name="chevR" size={18} />
          </button>
        ))}

      {p.chocolate && isCurrentMonth && <Chocolate budget={account.budget} spent={total} onBuy={p.onBuyChocolate} />}

      {p.inboxCount > 0 && (
        <div className="inboxcta">
          <span className="ic"><Icon name="inbox" /></span>
          <button className="t" onClick={p.onOpenInbox} style={{ textAlign: 'left' }}>
            <b>{p.inboxCount} {plural(p.inboxCount, 'трата ждёт', 'траты ждут', 'трат ждут')} проверки</b>
            <span>Пришли автоматически с телефона</span>
          </button>
          <button className="btn warn" style={{ padding: '0 12px' }} onClick={p.onConfirmAll}><Icon name="check" size={16} /> Все</button>
        </div>
      )}

      <form className="quick" onSubmit={submitQuick} autoComplete="off">
        <label htmlFor="qIn" className="sr">Быстрая строка: напишите трату</label>
        <input id="qIn" value={quick} placeholder={tt('quick')} enterKeyHint="done"
          onChange={(e) => { setQuick(e.target.value); setQuickErr(null); }} />
        <button className="btn pri" type="submit" aria-label="Добавить из строки"><Icon name="send" size={18} /></button>
      </form>
      {quickErr && <p className="qerr" role="alert">{quickErr}</p>}

      <InstallHint dismissible />

      {byDay.length === 0 && (
        <div className="empty">
          <div className="big" style={{ background: tint(account.color, 0.16), color: account.color }}><Icon name={account.icon} size={28} /></div>
          <b>В «{account.name}» пока пусто</b>
          Нажмите «+» или напишите «кофе 1200» в строке выше
        </div>
      )}

      {byDay.map((g) => (
        <section key={g.label}>
          <div className="sec"><h3>{g.label}</h3><span className="num">{money(g.sum, account.currency)}</span></div>
          <div className="list">
            {g.items.map((e) => {
              const c = cat(e.categoryId);
              const who = member(e.paidBy);
              const whoName = who ? (who.id === me.id ? 'Вы' : who.firstName) : '';
              return (
                <button key={e.id} className={`row ${e.pending ? 'pending' : ''}`} onClick={() => p.onEdit(e)}
                  aria-label={`${whoName ? whoName + ': ' : ''}${num(e.amount)} ${sym}, ${c.name}`}>
                  <span className="cico" style={{ background: tint(c.color, 0.16), color: c.color }}>
                    <Icon name={c.icon} />
                    {shared && who && <Avatar name={whoName} color={who.color} />}
                  </span>
                  <span className="t">
                    <b>{e.note || e.merchant || c.name}</b>
                    <span>
                      {shared && whoName ? `${whoName} · ` : (e.note || e.merchant) ? `${c.name} · ` : ''}{time(e.spentAt)}
                      {e.pending ? <span className="src warn">не отправлено</span> : <span className="src">{SOURCE_LABEL[e.source]}</span>}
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
