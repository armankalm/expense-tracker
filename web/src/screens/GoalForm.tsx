import { useState } from 'react';
import { api } from '../lib/api';
import { money, num } from '../lib/format';
import { deadlineLabel, GOAL_COLORS, GOAL_ICONS, GOAL_TEMPLATES, monthsFromNow, weeksUntil } from '../lib/goals';
import { Icon } from '../lib/icons';
import type { Account, Goal } from '../lib/types';

type Term = '3m' | '6m' | '1y' | 'date' | 'none';
const TERMS: { key: Term; label: string }[] = [
  { key: '3m', label: '3 мес' }, { key: '6m', label: '6 мес' }, { key: '1y', label: '1 год' }, { key: 'date', label: 'Дата' }, { key: 'none', label: 'Без срока' },
];
const termDate = (t: Term, custom: string) =>
  t === '3m' ? monthsFromNow(3) : t === '6m' ? monthsFromNow(6) : t === '1y' ? monthsFromNow(12) : t === 'date' ? custom || null : null;

type Props = {
  accounts: Account[];
  /** Счёт по умолчанию — тот, на котором человек сейчас */
  currentAccountId: string;
  editing?: Goal;
  template?: string;
  /** Подсказанная сумма (подушка из реальных трат) */
  presetTarget?: number;
  onClose: () => void;
  onSaved: (g: Goal, created: boolean) => void;
  onDeleted: (g: Goal) => void;
};

const digits = (s: string) => Number(s.replace(/\D/g, '').slice(0, 12) || 0);

/** Новая цель на одном экране: счёт, шаблон, сумма, срок, стартовые накопления — и сразу расчёт темпа */
export function GoalForm({ accounts, currentAccountId, editing, template, presetTarget, onClose, onSaved, onDeleted }: Props) {
  const tpl = GOAL_TEMPLATES.find((t) => t.key === template);
  const [accountId, setAccountId] = useState(editing?.accountId ?? currentAccountId);
  const [tplKey, setTplKey] = useState<string | null>(tpl?.key ?? null);
  const [name, setName] = useState(editing?.name ?? tpl?.name ?? '');
  const [icon, setIcon] = useState(editing?.icon ?? tpl?.icon ?? 'target');
  const [color, setColor] = useState(editing?.color ?? tpl?.color ?? GOAL_COLORS[0]!);
  const [target, setTarget] = useState(editing?.target ?? presetTarget ?? tpl?.target ?? 0);
  const [term, setTerm] = useState<Term>(editing ? (editing.deadline ? 'date' : 'none') : tpl?.key === 'cushion' ? 'none' : tpl?.key === 'weeks52' ? '1y' : '6m');
  const [customDate, setCustomDate] = useState(editing?.deadline ?? '');
  const [hasStart, setHasStart] = useState(false);
  const [start, setStart] = useState(0);
  const [location, setLocation] = useState(editing?.location ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const account = accounts.find((a) => a.id === accountId) ?? accounts[0]!;
  const deadline = termDate(term, customDate);
  const startSum = !editing && hasStart ? Math.min(start, target) : 0;
  const need = Math.max(0, target - (editing ? editing.saved : startSum));
  const startPct = target && startSum ? Math.floor((startSum / target) * 100) : 0;
  const weeks = deadline ? weeksUntil(deadline) : 0;

  const pickTemplate = (key: string) => {
    const t = GOAL_TEMPLATES.find((x) => x.key === key)!;
    setTplKey(key);
    setName(t.name);
    setIcon(t.icon);
    setColor(t.color);
    setTarget(t.target);
    setTerm(key === 'cushion' ? 'none' : key === 'weeks52' ? '1y' : '6m');
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) { setError('Введите название цели'); return; }
    if (!target) { setError('Сколько нужно накопить?'); return; }
    if (term === 'date' && !customDate) { setError('Выберите дату или другой срок'); return; }
    setBusy(true);
    const body = { name: name.trim(), icon, color, target, deadline, location: location.trim() || null };
    try {
      const r = editing
        ? await api<{ goal: Goal }>(`/goals/${editing.id}`, { method: 'PATCH', body })
        : await api<{ goal: Goal }>('/goals', { body: { ...body, accountId, start: startSum || undefined } });
      onSaved(r.goal, !editing);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!editing) return;
    if (!confirmDelete) { setConfirmDelete(true); return; }
    setBusy(true);
    try {
      await api(`/goals/${editing.id}`, { method: 'DELETE' });
      onDeleted(editing);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <main className="view">
      <header className="topbar">
        <button className="iconbtn" aria-label="Закрыть" onClick={onClose}><Icon name="x" /></button>
        <h2 style={{ flex: 1, fontSize: 20 }}>{editing ? 'Цель' : 'Новая цель'}</h2>
      </header>

      <form className="form" onSubmit={submit} noValidate style={{ marginTop: 0 }}>
        {!editing && (
          <div>
            <span className="lb">Счёт</span>
            <div className="g-chips" role="group" aria-label="Счёт цели">
              {accounts.map((a) => (
                <button type="button" key={a.id} className="g-chip" aria-pressed={a.id === accountId} onClick={() => setAccountId(a.id)}>
                  <span style={{ color: a.color, display: 'flex' }}><Icon name={a.icon} size={18} /></span>{a.name} · {a.type === 'shared' ? 'общий' : 'личный'}
                </button>
              ))}
            </div>
            <p className="g-hint" style={{ marginTop: 8 }}><Icon name={account.type === 'shared' ? 'users' : 'lock'} size={16} />
              <span>{account.type === 'shared' ? `Общая цель: увидят и смогут пополнять все участники «${account.name}»` : 'Личная цель: видите только вы'}</span></p>
          </div>
        )}

        {!editing && (
          <div>
            <span className="lb">На что копим</span>
            <div className="g-chips" role="group" aria-label="Шаблон цели">
              {GOAL_TEMPLATES.map((t) => (
                <button type="button" key={t.key} className="g-chip" aria-pressed={tplKey === t.key} onClick={() => pickTemplate(t.key)}>
                  <span style={{ color: t.color, display: 'flex' }}><Icon name={t.icon} size={18} /></span>{t.label}
                </button>
              ))}
            </div>
          </div>
        )}

        <label><span>Название</span>
          <input className="field" value={name} maxLength={40} placeholder="Например: Поездка в Стамбул" aria-invalid={!!error && !name.trim()}
            onChange={(e) => { setName(e.target.value); setError(null); }} />
        </label>

        <label><span>Сколько нужно</span>
          <div className="g-money">
            <input className="field num" inputMode="numeric" value={target ? num(target) : ''} placeholder="0"
              onChange={(e) => { setTarget(digits(e.target.value)); setError(null); }} />
            <i>₸</i>
          </div>
        </label>

        <div>
          <span className="lb">К какому сроку</span>
          <div className="seg" role="group" aria-label="Срок">
            {TERMS.map((t) => <button type="button" key={t.key} aria-pressed={term === t.key} onClick={() => setTerm(t.key)}>{t.label}</button>)}
          </div>
          {term === 'date' && (
            <input className="field" type="date" style={{ marginTop: 8 }} value={customDate} min={monthsFromNow(0)} aria-label="Дата цели"
              onChange={(e) => setCustomDate(e.target.value)} />
          )}
        </div>

        {!editing && (
          <>
            <button type="button" className="g-switch" role="switch" aria-checked={hasStart} onClick={() => setHasStart(!hasStart)}>
              <span><b>Уже есть накопления</b><small>Цель начнётся не с нуля</small></span>
              <span className="g-tg" aria-hidden="true" />
            </button>
            {hasStart && (
              <div className="g-money">
                <input className="field num" inputMode="numeric" value={start ? num(start) : ''} placeholder="Сколько уже есть" aria-label="Сколько уже есть"
                  onChange={(e) => setStart(digits(e.target.value))} />
                <i>₸</i>
              </div>
            )}
          </>
        )}

        {target > 0 && (
          <div className="g-calc" aria-live="polite">
            {deadline
              ? <><b className="num">≈ {money(Math.ceil(need / weeks), account.currency)} в неделю</b>
                  <span className="num">≈ {money(Math.ceil(need / weeks / 7), account.currency)} в день · до {deadlineLabel(deadline)}{startPct ? ` · старт с ${startPct}%` : ''}</span></>
              : <><b className="num">Осталось {money(need, account.currency)}</b>
                  <span>Без срока — откладывайте сколько удобно{startPct ? ` · старт с ${startPct}%` : ''}</span></>}
          </div>
        )}

        <label><span>Где лежат деньги <span style={{ fontWeight: 600 }}>(необязательно)</span></span>
          <input className="field" value={location} maxLength={40} placeholder="Kaspi Депозит, наличные, отдельная карта" onChange={(e) => setLocation(e.target.value)} />
        </label>

        <div><span className="lb">Иконка</span>
          <div className="icgrid" role="group" aria-label="Иконка">
            {GOAL_ICONS.map((i) => (
              <button type="button" key={i} aria-pressed={icon === i} aria-label={`Иконка ${i}`} onClick={() => setIcon(i)} style={{ color: icon === i ? color : undefined }}>
                <Icon name={i} size={20} />
              </button>
            ))}
          </div>
        </div>
        <div><span className="lb">Цвет</span>
          <div className="swatches" role="group" aria-label="Цвет">
            {GOAL_COLORS.map((c) => <button type="button" key={c} aria-pressed={color === c} aria-label={`Цвет ${c}`} onClick={() => setColor(c)} style={{ background: c }} />)}
          </div>
        </div>

        <p className="g-hint"><Icon name="alert" size={16} /><span>Wallet не переводит деньги — он считает. Держите копилку там, где удобно. Цели живут отдельно от бюджета: отложенное не считается тратой.</span></p>

        {error && <p className="ferr" role="alert"><Icon name="alert" size={16} /> {error}</p>}
        <button className="btn pri lg full" disabled={busy}><Icon name="check" size={18} /> {editing ? 'Сохранить' : 'Создать цель'}</button>
        {editing && (
          <button type="button" className="btn danger full" disabled={busy} onClick={remove}>
            <Icon name="trash" size={18} /> {confirmDelete ? 'Точно удалить? Нажмите ещё раз' : 'Удалить цель'}
          </button>
        )}
      </form>
    </main>
  );
}
