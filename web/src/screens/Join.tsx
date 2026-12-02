import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { Icon } from '../lib/icons';
import { Avatar } from './Home';

type Invite = { account: { id: string; name: string; icon: string; color: string }; members: { firstName: string; color: string }[] };

export function Join({ code, onDone }: { code: string; onDone: (accountId?: string) => void }) {
  const [invite, setInvite] = useState<Invite | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<Invite>(`/invites/${code}`).then(setInvite).catch((e) => setError((e as Error).message));
  }, [code]);

  const join = async () => {
    setBusy(true);
    try {
      const r = await api<{ accountId: string }>(`/invites/${code}/join`, { method: 'POST' });
      onDone(r.accountId);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <main className="login">
      {error ? (
        <>
          <h1>Приглашение не работает</h1>
          <p>{error}. Попросите прислать новую ссылку.</p>
          <button className="btn ghost lg full" onClick={() => onDone()}>На главную</button>
        </>
      ) : invite ? (
        <>
          <div className="logo" style={{ background: invite.account.color }}><Icon name={invite.account.icon} size={36} /></div>
          <div>
            <h1>«{invite.account.name}»</h1>
            <p style={{ marginTop: 8 }}>Вас пригласили в общий счёт. Вы будете видеть траты участников, а они — ваши траты в этом счёте.</p>
          </div>
          <div className="avs">
            {invite.members.map((m, i) => <Avatar key={i} name={m.firstName} color={m.color} />)}
            <span className="muted" style={{ marginLeft: 10, fontSize: 14 }}>{invite.members.map((m) => m.firstName).join(', ')}</span>
          </div>
          <button className="btn pri lg full" disabled={busy} onClick={join}>Присоединиться</button>
          <button className="btn ghost full" onClick={() => onDone()}>Не сейчас</button>
        </>
      ) : <span className="spinner" />}
    </main>
  );
}
