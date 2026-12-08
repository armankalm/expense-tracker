import { useCallback, useEffect, useState } from 'react';
import { useSheetDrag } from '../lib/sheetDrag';
import { api } from '../lib/api';
import { dayLabel, money, monthName, num, time, tint } from '../lib/format';
import { deadlineLabel, goalLeft, goalPct, isAchieved, nextMilestone } from '../lib/goals';
import { Icon } from '../lib/icons';
import type { Account, Goal, GoalEntry, User } from '../lib/types';
import { Ticks } from './Goals';
import { Avatar } from './Home';
import type { ToastData } from './Toast';

export type EntryResult = { goal: Goal; milestone: number | null };

const KIND: Record<GoalEntry['kind'], { title: string; icon: string; color: string }> = {
  skip: { title: 'Отказ от покупки', icon: 'ban', color: '#6EE7B7' },
  deposit: { title: 'Взнос', icon: 'coins', color: '#93C5FD' },
  start: { title: 'Старт цели', icon: 'flag', color: '#CBD5E1' },
};

type Props = {
  me: User;
  accounts: Account[];
  goalId: string;
  /** Открыть сразу окно взноса (кнопка «Отметить взнос» в понедельничном пуше) */
  depositOpen?: boolean;
  rev: number;
  onBack: () => void;
  onEdit: (g: Goal) => void;
  onSkip: (g: Goal) => void;
  onEntry: (r: EntryResult, entryId: string) => void;
  onToast: (t: ToastData) => void;
};

/** Цель: прогресс с вехами, темп, «Пополнить» и «Не купил», история — кто и сколько (без того, от чего отказались) */
export function GoalDetail({ me, accounts, goalId, depositOpen, rev, onBack, onEdit, onSkip, onEntry, onToast }: Props) {
  const [goal, setGoal] = useState<Goal | null>(null);
  const [entries, setEntries] = useState<GoalEntry[]>([]);
  const [deposit, setDeposit] = useState(!!depositOpen);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await api<{ goal: Goal; entries: GoalEntry[] }>(`/goals/${goalId}`);
      setGoal(r.goal);
      setEntries(r.entries);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [goalId]);
  useEffect(() => { void load(); }, [load, rev]);

  if (error) return <main className="view"><button className="back" onClick={onBack}><Icon name="chevL" size={18} /> Назад</button><div className="empty">{error}</div></main>;
  if (!goal) return <main className="view" aria-busy="true" />;

  const account = accounts.find((a) => a.id === goal.accountId);
  const shared = goal.accountType === 'shared';
  const pct = goalPct(goal);
  const done = isAchieved(goal);
  const next = nextMilestone(goal);
  const toNext = Math.max(0, (goal.target * next) / 100 - goal.saved);
  const who = (id: string) => (id === me.id ? 'Вы' : account?.members.find((m) => m.id === id)?.firstName ?? 'Участник');

  // Темп — позитивно: «впереди графика» или «чтобы успеть — N в неделю», без красного
  const pace = done
    ? 'Цель достигнута — можно тратить на то, ради чего копили.'
    : goal.deadline && goal.ahead !== null && goal.ahead >= 0
      ? `${goal.ahead > 0 ? `Вы впереди графика на ${money(goal.ahead, goal.currency)}` : 'Вы идёте по графику'}. До ${next}% осталось ${money(toNext, goal.currency)}.`
      : goal.deadline
        ? `Чтобы успеть к ${deadlineLabel(goal.deadline)}, нужно ${money(goal.weekly ?? 0, goal.currency)} в неделю. До ${next}% осталось ${money(toNext, goal.currency)}.`
        : `До ${next === 100 ? 'цели' : `${next}%`} осталось ${money(toNext, goal.currency)}.`;

  return (
    <main className="view">
      <header className="topbar">
        <button className="iconbtn" aria-label="Назад" onClick={onBack}><Icon name="chevL" /></button>
        <button className="iconbtn" aria-label="Изменить цель" onClick={() => onEdit(goal)}><Icon name="edit" /></button>
      </header>

      <section className="g-hero" style={{ background: `linear-gradient(150deg, ${tint(goal.color, 0.55)} 0%, #1E3A8A 85%)` }}>
        <span className="big" aria-hidden="true"><Icon name={goal.icon} size={150} /></span>
        <span className="lbl">
          {shared ? `Общая · ${goal.accountName}` : `Личная · ${goal.accountName}`}
          {shared && account && <span className="avs">{account.members.slice(0, 4).map((m) => <Avatar key={m.id} name={m.firstName} color={m.color} className="xs" />)}</span>}
          {goal.deadline && <span>· до {deadlineLabel(goal.deadline)}</span>}
        </span>
        <h2>{goal.name}</h2>
        <div className="sum num">{num(goal.saved)} <small>из {money(goal.target, goal.currency)}</small></div>
        <div className="g-bar" role="progressbar" aria-label="Прогресс цели" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
          <i style={{ width: `${pct}%` }} /><Ticks />
        </div>
        <div className="g-marks" aria-hidden="true"><span>0</span><span>25%</span><span>50%</span><span>75%</span><span>цель</span></div>
        <div className="g-pace"><Icon name={done ? 'check' : 'trend'} size={18} /><span>{pace}</span></div>
      </section>

      <div className="g-acts">
        <button className="btn ghost" onClick={() => setDeposit(true)}><Icon name="plus" size={18} /> Пополнить</button>
        <button className="btn ok" onClick={() => onSkip(goal)}><Icon name="ban" size={18} /> Не купил</button>
      </div>

      <div className="g-stats">
        <div className="card"><b className="num">{money(goal.skipsMonth, goal.currency)}</b><span>отказы от покупок в {monthName(new Date(), 'prep')}</span></div>
        {goal.deadline && !done
          ? <div className="card"><b className="num">{money(goal.weekly ?? 0, goal.currency)}</b><span>нужно в неделю до {deadlineLabel(goal.deadline)}</span></div>
          : <div className="card"><b className="num">{money(goalLeft(goal), goal.currency)}</b><span>{done ? 'осталось — цель закрыта' : 'осталось, без срока'}</span></div>}
      </div>

      <div className="sec"><h3>История</h3>{goal.location && <span>{goal.location}</span>}</div>
      {entries.length === 0
        ? <div className="card muted" style={{ fontSize: 14 }}>Пока пусто. Отметьте взнос или «Не купил», когда откажетесь от покупки.</div>
        : (
          <div className="list">
            {entries.map((e) => {
              const k = KIND[e.kind];
              return (
                <div key={e.id} className="row">
                  <span className="cico" style={{ background: tint(k.color, 0.16), color: k.color }}><Icon name={k.icon} /></span>
                  <span className="t"><b>{k.title}</b><span>{shared ? `${who(e.userId)} · ` : ''}{dayLabel(e.createdAt).toLowerCase()}, {time(e.createdAt)}</span></span>
                  <span className="amt num g-plus">+{money(e.amount, goal.currency)}</span>
                </div>
              );
            })}
          </div>
        )}

      {deposit && (
        <DepositSheet goal={goal} onClose={() => setDeposit(false)} onToast={onToast}
          onDone={(r, entryId) => { setDeposit(false); void load(); onEntry(r, entryId); }} />
      )}
    </main>
  );
}

/** Взнос: Wallet деньги не переводит — человек отмечает, что отложил. Подсказки: план недели и остаток. */
function DepositSheet({ goal, onClose, onDone, onToast }: {
  goal: Goal; onClose: () => void; onDone: (r: EntryResult, entryId: string) => void; onToast: (t: ToastData) => void;
}) {
  const sheetRef = useSheetDrag(onClose);
  const [value, setValue] = useState(goal.weekly && !isAchieved(goal) ? String(goal.weekly) : '');
  const [busy, setBusy] = useState(false);
  const amount = Number(value.replace(/\D/g, '') || 0);
  const quick = [goal.weekly, goalLeft(goal)].filter((v, i, a): v is number => !!v && v > 0 && a.indexOf(v) === i);

  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (!amount || busy) return;
    setBusy(true);
    const id = crypto.randomUUID();
    try {
      const r = await api<EntryResult>(`/goals/${goal.id}/entries`, { body: { id, kind: 'deposit', amount } });
      onDone(r, id);
    } catch (e) {
      setBusy(false);
      onToast({ text: 'Не сохранилось', sub: (e as Error).message, error: true });
    }
  };

  return (
    <>
      <div className="scrim top" onClick={onClose} />
      <section ref={sheetRef} className="sheet top" role="dialog" aria-modal="true" aria-label={`Взнос в «${goal.name}»`}>
        <div className="grab" />
        <div className="pk-head">
          <h3>Взнос в «{goal.name}»</h3>
          <button className="iconbtn" aria-label="Закрыть" onClick={onClose}><Icon name="x" size={18} /></button>
        </div>
        <form className="form" onSubmit={submit}>
          <label><span>Сколько отложили</span>
            <div className="g-money">
              <input className="field num" inputMode="numeric" autoFocus value={value ? num(amount) : ''} placeholder="0"
                onChange={(e) => setValue(e.target.value.replace(/\D/g, '').slice(0, 12))} />
              <i>₸</i>
            </div>
          </label>
          {quick.length > 0 && (
            <div className="g-chips" style={{ margin: 0, padding: 0 }}>
              {quick.map((v) => (
                <button type="button" key={v} className="g-chip num" aria-pressed={amount === v} onClick={() => setValue(String(v))}>
                  {v === goal.weekly ? 'По плану' : 'Весь остаток'} · {money(v, goal.currency)}
                </button>
              ))}
            </div>
          )}
          <p className="g-hint"><Icon name="alert" size={16} /><span>Wallet не переводит деньги — он считает. Отметьте взнос, когда отложите сумму туда, где копите{goal.location ? ` (${goal.location})` : ''}.</span></p>
          <button className="btn pri lg full" disabled={!amount || busy}>Отметить взнос{amount ? ` ${money(amount, goal.currency)}` : ''}</button>
        </form>
      </section>
    </>
  );
}
