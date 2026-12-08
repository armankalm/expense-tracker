import { useState } from 'react';
import { useSheetDrag } from '../lib/sheetDrag';
import { api } from '../lib/api';
import { plural, tint } from '../lib/format';
import { ACC_ICONS, COLORS, Icon } from '../lib/icons';
import type { Account, Category, Member, User } from '../lib/types';
import { AccountGroups } from './AccountPicker';
import { Avatar } from './Home';
import { InstallHint } from './InstallHint';
import { getPrefs } from '../lib/prefs';
import { tt } from '../lib/themed';
import { THEME_LABEL } from './Appearance';
import { REMINDER_LABEL, type ReminderMode } from './Reminders';

type Props = {
  me: User;
  accounts: Account[];
  currentId: string | null;
  categories: Category[];
  reminderMode: ReminderMode | null;
  onPick: (id: string) => void;
  onNewAccount: () => void;
  onOpenCategories: () => void;
  onOpenReminders: () => void;
  onOpenLook: () => void;
  onSetupApplePay: () => void;
  onLogout: () => void;
  /** Активных целей во всех счетах; null — ещё не загрузились */
  goalsCount: number | null;
  onOpenGoals: () => void;
};

export async function shareInvite(account: Account, url: string) {
  const text = `Присоединяйтесь к счёту «${account.name}» в Общем кошельке`;
  if (navigator.share) {
    await navigator.share({ title: account.name, text, url }).catch(() => {});
    return 'shared';
  }
  await navigator.clipboard.writeText(url);
  return 'copied';
}

export function Accounts(p: Props) {
  const { me, accounts } = p;
  const [copied, setCopied] = useState(false);
  const shared = accounts.filter((a) => a.type === 'shared');
  // Пригласить — в текущий общий счёт, если он мой, иначе в первый мой общий
  const inviteTo = [accounts.find((a) => a.id === p.currentId), ...shared].find((a) => a?.type === 'shared' && a.inviteUrl);

  // Все люди из общих счетов: я первым
  const people = new Map<string, Member>([[me.id, { id: me.id, firstName: me.firstName, color: me.color }]]);
  for (const a of shared) for (const m of a.members) people.set(m.id, m);
  const own = p.categories.filter((c) => c.ownerId).length;

  const invite = async () => {
    if (!inviteTo) return p.onNewAccount();
    const r = await shareInvite(inviteTo, inviteTo.inviteUrl!);
    if (r === 'copied') { setCopied(true); setTimeout(() => setCopied(false), 2000); }
  };

  return (
    <main className="view">
      <header className="topbar">
        <h2>{tt('accounts')}</h2>
        <button className="btn pri" onClick={p.onNewAccount}><Icon name="plus" size={18} /> Счёт</button>
      </header>

      <AccountGroups accounts={accounts} currentId={p.currentId} onPick={p.onPick} onNew={p.onNewAccount} />

      <div className="sec">
        <h3>Люди</h3>
        <button className="btn ghost" style={{ minHeight: 36, fontSize: 12.5 }} onClick={invite}>
          <Icon name={copied ? 'check' : 'link'} size={16} /> {copied ? 'Ссылка скопирована' : inviteTo ? `Пригласить в «${inviteTo.name}»` : 'Пригласить'}
        </button>
      </div>
      <div className="list">
        {[...people.values()].map((m) => {
          const accs = shared.filter((a) => a.members.some((x) => x.id === m.id)).map((a) => a.name);
          return (
            <div key={m.id} className="mrow">
              <Avatar name={m.firstName} color={m.color} />
              <div className="t">
                <b>{m.id === me.id ? `${m.firstName} (вы)` : m.firstName}</b>
                <span>{accs.length ? `В счетах: ${accs.join(', ')}` : 'Нет общих счетов'}</span>
              </div>
            </div>
          );
        })}
      </div>

      <div className="sec"><h3>Настройки</h3></div>
      <div className="list">
        <button className="linkrow" onClick={p.onOpenGoals}>
          <span className="ic"><Icon name="target" size={18} /></span>
          <span className="t">Цели и копилки<small>{p.goalsCount ? `Активных: ${p.goalsCount} · общие и личные` : 'На что копите — общие и личные цели'}</small></span>
          <Icon name="chevR" size={18} />
        </button>
        <button className="linkrow" onClick={p.onOpenCategories}>
          <span className="ic"><Icon name="grid" size={18} /></span>
          <span className="t">Категории<small>{p.categories.length} всего, из них своих: {own}</small></span>
          <Icon name="chevR" size={18} />
        </button>
        <button className="linkrow" onClick={p.onSetupApplePay}>
          <span className="ic"><Icon name="card" size={18} /></span>
          <span className="t">Apple Pay и Google Pay<small>Траты с телефона попадают во «Входящие» сами</small></span>
          <Icon name="chevR" size={18} />
        </button>
        <button className="linkrow" onClick={p.onOpenReminders}>
          <span className="ic"><Icon name="clock" size={18} /></span>
          <span className="t">Напоминания<small>{p.reminderMode ? REMINDER_LABEL[p.reminderMode] : 'Приходят от Telegram-бота'}</small></span>
          <Icon name="chevR" size={18} />
        </button>
        <button className="linkrow" onClick={p.onOpenLook}>
          <span className="ic"><Icon name="spark" size={18} /></span>
          <span className="t">Оформление<small>{THEME_LABEL[getPrefs().theme]}{getPrefs().chocolate ? ' · рулетка на главной' : ''}</small></span>
          <Icon name="chevR" size={18} />
        </button>
      </div>

      <div className="sec"><h3>Telegram-бот</h3></div>
      <div className="card" style={{ fontSize: 14, lineHeight: 1.6 }}>
        Пишите боту траты текстом: <b>кофе 1200</b>, <b>такси 2 500</b>.<br />
        <span className="muted">Счёт для таких трат меняется командой /account в боте.</span>
      </div>

      <InstallHint />

      <div className="sec"><h3>Профиль</h3></div>
      <div className="list">
        <div className="mrow">
          <Avatar name={me.firstName} color={me.color} />
          <span className="t"><b>{me.firstName} {me.lastName ?? ''}</b><span>{[me.username && `@${me.username}`, me.phone].filter(Boolean).join(' · ') || 'Telegram'}</span></span>
          <button className="btn ghost" onClick={p.onLogout}><Icon name="logout" size={18} /> Выйти</button>
        </div>
      </div>
    </main>
  );
}

/** Новый счёт: вторая шторка, как в макете — превью, тип, название, иконка, цвет, бюджет */
export function NewAccount({ onClose, onCreated }: { onClose: () => void; onCreated: (a: Account) => void }) {
  const sheetRef = useSheetDrag(onClose);
  const [type, setType] = useState<'shared' | 'personal'>('shared');
  const [name, setName] = useState('');
  const [icon, setIcon] = useState('users');
  const [color, setColor] = useState(COLORS[2]!);
  const [budget, setBudget] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) { setError('Введите название счёта'); return; }
    setBusy(true);
    try {
      const { account } = await api<{ account: Account }>('/accounts', {
        body: { name: name.trim(), type, icon, color, budget: Number(budget.replace(/\D/g, '') || 0) },
      });
      if (account.inviteUrl) await shareInvite(account, account.inviteUrl).catch(() => {});
      onCreated(account);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <>
      <div className="scrim top" onClick={onClose} />
      <section ref={sheetRef} className="sheet top" role="dialog" aria-modal="true" aria-label="Новый счёт">
        <div className="grab" />
        <div className="pk-head">
          <h3>Новый счёт</h3>
          <button className="iconbtn" aria-label="Закрыть" onClick={onClose}><Icon name="x" size={18} /></button>
        </div>
        <div className="preview">
          <span className="aico" style={{ background: tint(color, 0.2), color }}><Icon name={icon} /></span>
          <span><b>{name.trim() || 'Название счёта'}</b><span>{type === 'shared' ? 'Общий · пригласите по ссылке' : 'Личный · видите только вы'}</span></span>
        </div>
        <form className="form" onSubmit={submit} noValidate>
          <div><span className="lb">Тип</span>
            <div className="seg">
              <button type="button" aria-pressed={type === 'shared'} onClick={() => { setType('shared'); if (icon === 'wallet') setIcon('users'); }}><Icon name="users" size={16} /> Общий</button>
              <button type="button" aria-pressed={type === 'personal'} onClick={() => { setType('personal'); if (icon === 'users') setIcon('wallet'); }}><Icon name="lock" size={16} /> Личный</button>
            </div>
          </div>
          <label><span>Название</span>
            <input className="field" autoFocus value={name} maxLength={28} aria-invalid={!!error}
              placeholder={type === 'shared' ? 'Например: Дача, Отпуск, Ремонт' : 'Например: Хобби, Накопления'}
              onChange={(e) => { setName(e.target.value); setError(null); }} />
          </label>
          {error && <p className="ferr" role="alert"><Icon name="alert" size={16} /> {error}</p>}
          <div><span className="lb">Иконка</span>
            <div className="icgrid" role="group" aria-label="Иконка">
              {ACC_ICONS.map((i) => (
                <button type="button" key={i} aria-pressed={icon === i} aria-label={`Иконка ${i}`} onClick={() => setIcon(i)} style={{ color: icon === i ? color : undefined }}>
                  <Icon name={i} size={20} />
                </button>
              ))}
            </div>
          </div>
          <div><span className="lb">Цвет</span>
            <div className="swatches" role="group" aria-label="Цвет">
              {COLORS.map((c) => <button type="button" key={c} aria-pressed={color === c} aria-label={`Цвет ${c}`} onClick={() => setColor(c)} style={{ background: c }} />)}
            </div>
          </div>
          <label><span>Бюджет на месяц, ₸ <span style={{ fontWeight: 600 }}>(необязательно)</span></span>
            <input className="field num" inputMode="numeric" value={budget} placeholder="Без лимита"
              onChange={(e) => setBudget(Number(e.target.value.replace(/\D/g, '') || 0).toLocaleString('ru-RU').replace(/^0$/, ''))} />
          </label>
          {type === 'shared' && <p className="muted" style={{ fontSize: 13 }}>После создания откроется ссылка-приглашение: отправьте её семье. Новый участник войдёт в одно касание.</p>}
          <button className="btn pri lg full" disabled={busy}><Icon name="check" size={18} /> Создать счёт</button>
        </form>
      </section>
    </>
  );
}

export const accountsLabel = (n: number) => `${n} ${plural(n, 'счёт', 'счёта', 'счетов')}`;
