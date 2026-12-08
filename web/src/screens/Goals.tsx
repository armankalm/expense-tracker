import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { money, monthName, num, plural, tint } from '../lib/format';
import { deadlineLabel, GOAL_TEMPLATES, goalLeft, goalPct, isAchieved, pctLabel } from '../lib/goals';
import { Icon } from '../lib/icons';
import type { Account, Goal, GoalHints, User } from '../lib/types';
import { Avatar } from './Home';

export const Ticks = () => <><span className="tick" style={{ left: '25%' }} /><span className="tick" style={{ left: '50%' }} /><span className="tick" style={{ left: '75%' }} /></>;

export const GoalCover = ({ g, size = 22 }: { g: Pick<Goal, 'icon' | 'color'>; size?: number }) => (
  <span className="g-cover" style={{ background: tint(g.color, 0.16), color: g.color }}><Icon name={g.icon} size={size} /></span>
);

/** Подпись темпа: «до 1 мая · 75 000 ₸ в месяц» или «без срока» */
export const goalSub = (g: Goal) =>
  (g.deadline ? `до ${deadlineLabel(g.deadline)}${g.monthly && !isAchieved(g) ? ` · ${money(g.monthly, g.currency)} в месяц` : ''}` : 'без срока')
  + (g.rate ? ` · ${pctLabel(g.rate)}` : '');

/** Карточка цели: прогресс с отметками 25/50/75%. foot — нижняя строка (на главной — отказы в этом месяце) */
export function GoalCard({ g, onOpen, foot }: { g: Goal; onOpen: () => void; foot?: React.ReactNode }) {
  const pct = goalPct(g);
  return (
    <button className="g-card" onClick={onOpen} aria-label={`${g.name}: ${Math.floor(pct)}%, ${num(g.saved)} из ${money(g.target, g.currency)}`}>
      <div className="g-top">
        <GoalCover g={g} />
        <span className="t"><b>{g.name}</b><span>{goalSub(g)}</span></span>
        <span className="g-pct num">{Math.floor(pct)}%</span>
      </div>
      <div className="g-bar" aria-hidden="true"><i style={{ width: `${pct}%`, background: g.color }} /><Ticks /></div>
      <div className="g-foot num">
        {foot ?? <>
          <span><b>{num(g.saved)}</b> из {money(g.target, g.currency)}</span>
          <span>{g.location ?? `ещё ${money(goalLeft(g), g.currency)}`}</span>
        </>}
      </div>
    </button>
  );
}

type Props = {
  me: User;
  accounts: Account[];
  currentAccount: Account;
  goals: Goal[] | null;
  onBack: () => void;
  onOpen: (id: string) => void;
  onNew: (template?: string, target?: number) => void;
  onOpenCalc: () => void;
};

/** Все цели по счетам: общие (видят и пополняют все участники) и личные */
export function Goals({ me, accounts, currentAccount, goals, onBack, onOpen, onNew, onOpenCalc }: Props) {
  const list = goals ?? [];
  const active = list.filter((g) => !isAchieved(g));
  const done = list.filter(isAchieved);
  // общие счета первыми, текущий счёт — первым в своей группе
  const groups = [...accounts]
    .sort((a, b) => (a.type === b.type ? Number(b.id === currentAccount.id) - Number(a.id === currentAccount.id) : a.type === 'shared' ? -1 : 1))
    .map((a) => ({ account: a, items: active.filter((g) => g.accountId === a.id) }))
    .filter((x) => x.items.length);
  const currency = list[0]?.currency ?? currentAccount.currency;
  const total = list.filter((g) => g.currency === currency).reduce((s, g) => s + g.saved, 0);
  const skips = list.filter((g) => g.currency === currency).reduce((s, g) => s + g.skipsMonth, 0);
  // план на все цели со сроком: сколько откладывать в месяц и в неделю вместе
  const planned = active.filter((g) => g.currency === currency && g.monthly);
  const perMonth = planned.reduce((s, g) => s + (g.monthly ?? 0), 0);
  const perWeek = planned.reduce((s, g) => s + (g.weekly ?? 0), 0);

  return (
    <main className="view">
      <header className="topbar">
        <button className="iconbtn" aria-label="Назад" onClick={onBack}><Icon name="chevL" /></button>
        <h2 style={{ flex: 1 }}>Цели</h2>
        {list.length > 0 && <button className="iconbtn" aria-label="Новая цель" onClick={() => onNew()}><Icon name="plus" /></button>}
      </header>

      {goals && !list.length && <GoalsEmpty account={currentAccount} onNew={onNew} />}

      {list.length > 0 && (
        <section className="card g-total">
          <span className="cico" style={{ background: 'rgba(16,185,129,.16)', color: '#6EE7B7' }}><Icon name="coins" /></span>
          <div className="t"><span>Отложено на цели</span><b className="num">{money(total, currency)}</b></div>
          <div className="r"><span>не купили в {monthName(new Date(), 'prep')}</span><b className="num">+{money(skips, currency)}</b></div>
          {perMonth > 0 && (
            <div className="g-plan">
              <span>Откладывать на все цели</span>
              <b className="num">{money(perMonth, currency)} <small>в месяц</small></b>
              <em className="num">≈ {money(perWeek, currency)} в неделю · {planned.length} {plural(planned.length, 'цель', 'цели', 'целей')} со сроком</em>
            </div>
          )}
        </section>
      )}

      {groups.map(({ account: a, items }) => (
        <section key={a.id}>
          <div className="sec">
            <h3>{a.type === 'shared' ? 'Общие' : 'Личные'} · {a.name}</h3>
            {a.type === 'shared'
              ? <span className="avs" aria-label={`Видят и пополняют: ${a.members.map((m) => (m.id === me.id ? 'вы' : m.firstName)).join(', ')}`}>
                  {a.members.slice(0, 4).map((m) => <Avatar key={m.id} name={m.firstName} color={m.color} className="xs" />)}
                </span>
              : <span>только вы</span>}
          </div>
          {items.map((g) => <GoalCard key={g.id} g={g} onOpen={() => onOpen(g.id)} />)}
        </section>
      ))}

      <button className="g-cta" style={{ marginTop: 20 }} onClick={onOpenCalc}>
        <span className="cico" style={{ background: 'rgba(59,130,246,.16)', color: '#93C5FD' }}><Icon name="chart" /></span>
        <span className="t"><b>Калькулятор вклада</b><span>Сложный процент: ставка, капитализация, пополнения, налог</span></span>
        <Icon name="chevR" size={18} />
      </button>

      {done.length > 0 && (
        <>
          <div className="sec"><h3>Достигнуто · {done.length}</h3></div>
          <div className="list">
            {done.map((g) => (
              <button key={g.id} className="row" onClick={() => onOpen(g.id)}>
                <GoalCover g={g} size={20} />
                <span className="t"><b>{g.name}</b><span className="num">{money(g.target, g.currency)} · {g.accountName}</span></span>
                <span style={{ color: '#6EE7B7', display: 'flex' }}><Icon name="check" /></span>
              </button>
            ))}
          </div>
        </>
      )}
    </main>
  );
}

/** Первая цель: сразу предлагаем действие. Сумму подушки считаем из реальных трат счёта. */
export function GoalsEmpty({ account, onNew }: { account: Account; onNew: (template?: string, target?: number) => void }) {
  const [cushion, setCushion] = useState<number | null>(null);
  useEffect(() => {
    void api<GoalHints>('/goals/hints', { query: { accountId: account.id } }).then((h) => setCushion(h.cushion)).catch(() => {});
  }, [account.id]);
  const shown = GOAL_TEMPLATES.filter((t) => ['trip', 'cushion', 'weeks52'].includes(t.key));

  return (
    <section className="g-empty">
      <div className="big"><Icon name="target" size={38} /></div>
      <h3>На что копите?</h3>
      <p>Дайте деньгам имя — так их проще не тратить. Каждый отказ от лишней покупки будет приближать цель.</p>
      <div className="g-tpl">
        {shown.map((t) => (
          <button key={t.key} className="g-card" onClick={() => onNew(t.key, t.key === 'cushion' && cushion ? cushion : undefined)}>
            <div className="g-top">
              <GoalCover g={t} />
              <span className="t"><b>{t.name}</b>
                <span>{t.key === 'cushion' && cushion ? `3 месяца ваших трат ≈ ${money(cushion, account.currency)}` : t.hint}</span>
              </span>
              <Icon name="chevR" size={18} />
            </div>
          </button>
        ))}
      </div>
      <button className="btn ghost full" style={{ marginTop: 12 }} onClick={() => onNew()}><Icon name="plus" size={18} /> Своя цель</button>
    </section>
  );
}
