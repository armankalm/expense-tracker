import { useMemo, useState } from 'react';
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
};

/** Отчёт за месяц: по категориям или «кто тратил» (для общих счетов) и итоги по всем счетам */
export function Report({ account, accounts, month, expenses, categories, onPickAccount }: Props) {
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

      {rows.length && total ? (
        <div className="card">
          {rows.map((r) => (
            <div key={r.id} className="brow">
              <div className="nm">
                {r.icon
                  ? <span style={{ color: r.color, display: 'flex' }}><Icon name={r.icon} size={18} /></span>
                  : <span className="av xs" style={{ background: r.color }}>{r.name[0]}</span>}
                <span className="ell">{r.name}</span>
              </div>
              <div className="tr"><i style={{ width: `${(r.v / max) * 100}%`, background: r.color }} /></div>
              <div className="v num">{money(r.v, account.currency)}</div>
            </div>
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
