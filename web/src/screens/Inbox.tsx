import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { money, num, plural, SOURCE_LABEL, time, tint } from '../lib/format';
import { Icon } from '../lib/icons';
import { tt } from '../lib/themed';
import type { Account, Category, Expense } from '../lib/types';
import { AccountPicker } from './AccountPicker';
import type { ToastData } from './Toast';

type Props = {
  items: Expense[];
  accounts: Account[];
  loadCats: (accountId: string) => Promise<Category[]>;
  onChanged: (toast?: ToastData) => void;
  onConfirmAll: () => Promise<void>;
  onSetup: () => void;
};

const GUESS_LABEL = { rule: 'запомнили', keyword: 'по названию', none: 'выберите' } as const;

/**
 * Автотраты из Apple Pay, Google Pay и push банка. Одно касание «Подтвердить» — с угаданной категорией;
 * другую категорию выбирают в списке, и магазин запоминается для всего счёта.
 */
export function Inbox({ items, accounts, loadCats, onChanged, onConfirmAll, onSetup }: Props) {
  const [busy, setBusy] = useState(false);
  const withAmount = items.filter((i) => i.amount > 0).length;

  return (
    <main className="view">
      <header className="topbar">
        <h2>{tt('inbox')}</h2>
        {withAmount > 0 && (
          <button className="btn ok" disabled={busy} onClick={async () => { setBusy(true); await onConfirmAll(); setBusy(false); }}>
            <Icon name="check" size={18} /> Подтвердить все
          </button>
        )}
      </header>
      <p className="note">
        Эти траты приложение поймало само — из Apple Pay или Google Pay. Пока вы их не подтвердите, их видите только вы и в суммы счёта они не входят.
        Проверьте категорию и счёт и подтвердите.
      </p>

      {items.length === 0 && (
        <div className="empty">
          <div className="big"><Icon name="check" size={28} /></div>
          <b>Всё разобрано</b>
          Новые оплаты Apple Pay и Google Pay появятся здесь автоматически.
          <button className="btn ghost" style={{ marginTop: 14 }} onClick={onSetup}><Icon name="card" size={18} /> Настроить автотраты</button>
        </div>
      )}

      {items.map((item) => (
        <InboxCard key={item.id} item={item} accounts={accounts} loadCats={loadCats} onChanged={onChanged} />
      ))}
    </main>
  );
}

function InboxCard({ item, accounts, loadCats, onChanged }: { item: Expense } & Pick<Props, 'accounts' | 'loadCats' | 'onChanged'>) {
  const [accountId, setAccountId] = useState(item.accountId);
  const [cats, setCats] = useState<Category[]>([]);
  const [categoryId, setCategoryId] = useState(item.categoryId);
  const [catOpen, setCatOpen] = useState(false);
  const [pickAcct, setPickAcct] = useState(false);
  const [amount, setAmount] = useState(item.amount ? String(item.amount) : '');
  const [busy, setBusy] = useState(false);
  const account = accounts.find((a) => a.id === accountId) ?? accounts[0]!;
  const personal = accounts.find((a) => a.type === 'personal');

  useEffect(() => { void loadCats(accountId).then(setCats).catch(() => setCats([])); }, [accountId, loadCats]);

  // Если сменили счёт, выбранной категории там может не быть — тогда «Другое»
  const cat = cats.find((c) => c.id === categoryId) ?? cats.find((c) => c.slug === 'other');
  const changed = categoryId !== item.categoryId;
  const sum = Number(amount.replace(/\D/g, '') || 0);

  const confirm = async (toAccount: Account, category: Category | undefined) => {
    if (!sum || !category) return;
    setBusy(true);
    try {
      await api(`/inbox/${item.id}/confirm`, { body: { categoryId: category.id, accountId: toAccount.id, amount: sum } });
      onChanged({ text: `${category.name} · ${money(sum, toAccount.currency)}`, sub: `→ ${toAccount.name}` });
    } catch (e) {
      setBusy(false);
      onChanged({ text: 'Не записалось', sub: (e as Error).message, error: true });
    }
  };

  // «Личное» — в личный счёт; категорию берём ту же, если она там видна, иначе «Другое»
  const toPersonal = async () => {
    if (!personal) return;
    const pc = await loadCats(personal.id);
    await confirm(personal, pc.find((c) => c.id === cat?.id) ?? pc.find((c) => c.slug === 'other'));
  };

  const dismiss = async () => {
    setBusy(true);
    await api(`/expenses/${item.id}`, { method: 'DELETE' }).catch(() => {});
    onChanged({ text: 'Не учитываем', sub: item.merchant ?? undefined });
  };

  return (
    <article className="icard" aria-busy={busy}>
      <div className="top">
        <div style={{ minWidth: 0 }}>
          <div className="m ell">{item.merchant ?? 'Покупка'}</div>
          <div className="s"><span className="src">{SOURCE_LABEL[item.source]}</span> {item.card ? `${item.card} · ` : ''}{time(item.spentAt)}</div>
        </div>
        {item.amount > 0
          ? <div className="a num">−{money(item.amount, account.currency)}</div>
          : <input className="field num amt-in" inputMode="numeric" placeholder="Сумма" aria-label="Сумма" value={amount}
              onChange={(e) => setAmount(num(Number(e.target.value.replace(/\D/g, '') || 0)).replace(/^0$/, ''))} />}
      </div>

      {item.note && (/^Команда прислала/.test(item.note)
        ? <p className="inote warn"><Icon name="alert" size={16} /> {item.note}</p>
        : <p className="inote">{item.note}</p>)}
      {item.duplicateOf && (
        <p className="inote warn"><Icon name="alert" size={16} /> Похоже, эту покупку уже внесли вручную. Если так — нажмите ✕.</p>
      )}
      {!item.amount && <p className="inote warn"><Icon name="alert" size={16} /> Сумма не пришла с телефона — введите её.</p>}

      {cat && (
        <button className="catpick" aria-expanded={catOpen} onClick={() => setCatOpen((o) => !o)}>
          <span className="ci" style={{ background: tint(cat.color, 0.18), color: cat.color }}><Icon name={cat.icon} /></span>
          {cat.name}
          {!changed && item.guess && accountId === item.accountId && <em><Icon name="spark" size={14} /> {GUESS_LABEL[item.guess]}</em>}
          <Icon name="chevD" size={16} />
        </button>
      )}
      <button className="acctchip" aria-haspopup="dialog" onClick={() => setPickAcct(true)}>
        <Icon name={account.type === 'shared' ? 'users' : 'lock'} size={16} /> В счёт: <b>{account.name}</b> <Icon name="chevD" size={16} />
      </button>
      {catOpen && (
        <div className="minichips" role="group" aria-label="Категория">
          {cats.map((c) => (
            <button key={c.id} aria-pressed={c.id === cat?.id} onClick={() => { setCategoryId(c.id); setCatOpen(false); }}>{c.name}</button>
          ))}
        </div>
      )}

      <div className="iacts">
        {personal && personal.id !== accountId && (
          <button className="btn ghost" disabled={busy || !sum} aria-label="В личный счёт" onClick={toPersonal}><Icon name="lock" size={16} /> Личное</button>
        )}
        <button className="btn ghost" disabled={busy} aria-label="Не трата, удалить" onClick={dismiss}><Icon name="x" size={16} /></button>
        <button className="btn ok grow" disabled={busy || !sum} onClick={() => confirm(account, cat)}><Icon name="check" size={16} /> Подтвердить</button>
      </div>
      {changed && <p className="muted" style={{ fontSize: 12, marginTop: 8 }}>Запомним: «{item.merchant}» → {cat?.name}</p>}

      {pickAcct && (
        <AccountPicker title="В какой счёт" accounts={accounts} currentId={accountId} onPick={setAccountId} onClose={() => setPickAcct(false)} />
      )}
    </article>
  );
}

export const confirmAllToast = (r: { confirmed: number; skipped: number }): ToastData => ({
  text: `Записано ${r.confirmed} ${plural(r.confirmed, 'трата', 'траты', 'трат')}`,
  sub: r.skipped ? `${r.skipped} без суммы — введите её вручную` : undefined,
});
