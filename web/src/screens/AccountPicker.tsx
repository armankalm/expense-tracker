import { currencySymbol, num, plural, tint } from '../lib/format';
import { useSheetDrag } from '../lib/sheetDrag';
import { Icon } from '../lib/icons';
import type { Account } from '../lib/types';
import { Avatar } from './Home';

export const membersLabel = (a: Account) =>
  a.type === 'shared' ? `${a.members.length} ${plural(a.members.length, 'участник', 'участника', 'участников')}` : 'Только вы';

export function AccountRow({ a, current, onClick }: { a: Account; current?: boolean; onClick: () => void }) {
  return (
    <button className="arow" aria-current={current} onClick={onClick}>
      <span className="aico" style={{ background: tint(a.color, 0.2), color: a.color }}><Icon name={a.icon} /></span>
      <span className="t">
        <b>{a.name}</b>
        <span className="num">{membersLabel(a)} · {num(a.spent)}{a.budget ? ` из ${num(a.budget)}` : ''} {currencySymbol(a.currency)}</span>
      </span>
      {a.type === 'shared'
        ? <span className="avs">{a.members.slice(0, 3).map((m) => <Avatar key={m.id} name={m.firstName} color={m.color} className="sm" />)}</span>
        : <span style={{ color: 'var(--faint)' }}><Icon name="lock" size={18} /></span>}
      {current && <span className="selmark"><Icon name="check" size={16} /></span>}
    </button>
  );
}

export function AccountGroups({ accounts, currentId, onPick, onNew }: {
  accounts: Account[]; currentId?: string | null; onPick: (id: string) => void; onNew?: () => void;
}) {
  const shared = accounts.filter((a) => a.type === 'shared');
  const personal = accounts.filter((a) => a.type === 'personal');
  return (
    <>
      {shared.length > 0 && <>
        <div className="pk-sec">Общие · {shared.length}</div>
        <div className="list">{shared.map((a) => <AccountRow key={a.id} a={a} current={a.id === currentId} onClick={() => onPick(a.id)} />)}</div>
      </>}
      <div className="pk-sec">Личные · {personal.length}</div>
      <div className="list">
        {personal.map((a) => <AccountRow key={a.id} a={a} current={a.id === currentId} onClick={() => onPick(a.id)} />)}
        {onNew && (
          <button className="addrow" onClick={onNew}>
            <span className="aico"><Icon name="plus" size={18} /></span>Новый счёт — общий или личный
          </button>
        )}
      </div>
    </>
  );
}

/** Вторая шторка поверх экрана или шторки ввода */
export function AccountPicker({ title, accounts, currentId, onPick, onNew, onClose }: {
  title: string; accounts: Account[]; currentId?: string | null;
  onPick: (id: string) => void; onNew?: () => void; onClose: () => void;
}) {
  const sheetRef = useSheetDrag(onClose);
  return (
    <>
      <div className="scrim top" onClick={onClose} />
      <section ref={sheetRef} className="sheet top" role="dialog" aria-modal="true" aria-label={title}>
        <div className="grab" />
        <div className="pk-head">
          <h3>{title}</h3>
          <button className="iconbtn" aria-label="Закрыть" onClick={onClose}><Icon name="x" size={18} /></button>
        </div>
        <AccountGroups accounts={accounts} currentId={currentId} onPick={(id) => { onPick(id); onClose(); }} onNew={onNew} />
      </section>
    </>
  );
}
