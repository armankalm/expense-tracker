import { useMemo, useState } from 'react';
import { currencySymbol, dayLabel, money, monthName, num, plural, SOURCE_LABEL, time, tint } from '../lib/format';
import { Icon } from '../lib/icons';
import type { Account, Category, Expense, User } from '../lib/types';
import { InstallHint } from './InstallHint';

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
};

export const Avatar = ({ name, color, className }: { name: string; color: string; className?: string }) => (
  <span className={`av ${className ?? ''}`} style={{ background: color }} title={name}>{name[0]?.toUpperCase()}</span>
);

const FALLBACK_CAT: Category = { id: '', slug: 'other', name: 'Другое', icon: 'more', color: '#64748B', keywords: [], ownerId: null, accountId: null };

export function Home(p: Props) {
  const { me, account, month, expenses, categories } = p;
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

      <section className="card hero" style={{ background: `linear-gradient(135deg, ${tint(account.color, 0.55)} 0%, ${tint(account.color, 0.22)} 100%), #141C2F` }}>
        <div className="head">
          <span className="lbl">Потрачено в {monthName(month, 'prep')}{month.getFullYear() !== now.getFullYear() ? ` ${month.getFullYear()}` : ''}</span>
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
            <div className="meta num">
              <span>{left < 0 ? `Перерасход ${money(-left, account.currency)}` : `Осталось ${money(left, account.currency)}`}</span>
              {isCurrentMonth && left > 0 && <span>≈ {money(left / daysLeft, account.currency)} в день</span>}
            </div>
          </>
        )}
        <div className={`sync ${pendingCount ? 'wait' : ''}`}>
          <Icon name="cloud" size={16} />
          {pendingCount
            ? `${pendingCount} ${plural(pendingCount, 'трата ждёт', 'траты ждут', 'трат ждут')} сети`
            : shared ? `Синхронизировано · ${account.members.length} ${plural(account.members.length, 'участник', 'участника', 'участников')}` : 'Синхронизировано между вашими устройствами'}
        </div>
      </section>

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
        <input id="qIn" value={quick} placeholder="Напишите: «кофе 1200» и Enter" enterKeyHint="done"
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
