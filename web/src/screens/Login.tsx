import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { Icon } from '../lib/icons';
import type { User } from '../lib/types';
import { InstallHint } from './InstallHint';

type Start = { token: string; botUrl: string; expiresInSec: number };
type Status = { status: 'pending' | 'expired' } | { status: 'ok'; user: User };

/**
 * Вход через бота: токен создаём заранее, чтобы ссылка t.me открывалась прямо по нажатию
 * (window.open после await блокируется браузером). Пока пользователь в Telegram — опрашиваем статус.
 */
export function Login({ onLogin, note }: { onLogin: (u: User) => void; note?: string }) {
  const [mode, setMode] = useState<'telegram' | 'phone'>(() => (localStorage.getItem('login-mode') === 'phone' ? 'phone' : 'telegram'));
  const pick = (m: 'telegram' | 'phone') => { localStorage.setItem('login-mode', m); setMode(m); };
  return (
    <main className="login">
      <div className="logo"><Icon name="wallet" size={36} /></div>
      <div>
        <h1>Общий кошелёк</h1>
        <p style={{ marginTop: 8 }}>{note ?? 'Учёт расходов на всю семью: общие и личные счета, траты в пару касаний.'}</p>
      </div>
      <div className="seg" role="group" aria-label="Способ входа">
        <button aria-pressed={mode === 'telegram'} onClick={() => pick('telegram')}>Через Telegram</button>
        <button aria-pressed={mode === 'phone'} onClick={() => pick('phone')}>По номеру</button>
      </div>
      {mode === 'telegram' ? <TelegramLogin onLogin={onLogin} /> : <PhoneLogin onLogin={onLogin} />}
      <InstallHint />
    </main>
  );
}

function TelegramLogin({ onLogin }: { onLogin: (u: User) => void }) {
  const [start, setStart] = useState<Start | null>(null);
  const [opened, setOpened] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const startedAt = useRef(0);

  const refresh = useCallback(async () => {
    try {
      setError(null);
      const s = await api<Start>('/auth/telegram/start', { method: 'POST' });
      startedAt.current = Date.now();
      setStart(s);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  useEffect(() => {
    if (!start) return;
    let stop = false;
    const tick = async () => {
      if (stop || document.visibilityState !== 'visible') return;
      if (Date.now() - startedAt.current > (start.expiresInSec - 30) * 1000) return void refresh();
      try {
        const r = await api<Status>('/auth/telegram/status', { query: { token: start.token } });
        if (r.status === 'ok') onLogin(r.user);
        else if (r.status === 'expired') void refresh();
      } catch { /* нет сети — попробуем на следующем тике */ }
    };
    const id = setInterval(tick, 2000);
    document.addEventListener('visibilitychange', tick);
    return () => { stop = true; clearInterval(id); document.removeEventListener('visibilitychange', tick); };
  }, [start, onLogin, refresh]);

  const bot = start?.botUrl.match(/t\.me\/([^?]+)\?start=(.+)$/);

  return (
    <>
      <ol className="steps">
        <li>Нажмите кнопку — откроется наш бот в Telegram</li>
        <li>Нажмите «Старт», затем «Войти»</li>
        <li>Вернитесь сюда — вход произойдёт сам</li>
      </ol>

      {start ? (
        <a className="btn tg lg full" href={start.botUrl} target="_blank" rel="noopener noreferrer" onClick={() => setOpened(true)}>
          <Icon name="send" /> Войти через Telegram
        </a>
      ) : (
        <button className="btn tg lg full" disabled>{error ? 'Сервер недоступен' : 'Готовим вход…'}</button>
      )}
      {error && <button className="btn ghost" onClick={refresh}>Повторить</button>}

      {opened && start && (
        <p style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 14 }}>
          <span className="spinner" /> Ждём подтверждения в Telegram…
        </p>
      )}
      {opened && bot && (
        <p style={{ fontSize: 13 }}>
          Telegram не открылся? <a href={`tg://resolve?domain=${bot[1]}&start=${bot[2]}`}>Открыть в приложении</a>
        </p>
      )}
    </>
  );
}

type PhoneStart = { via: 'bot' | 'gateway'; isNew: boolean; resendInSec: number; phone: string };

/** Вход по номеру: 4-значный код приходит в Telegram — от нашего бота или от «Verification Codes» */
function PhoneLogin({ onLogin }: { onLogin: (u: User) => void }) {
  const [phone, setPhone] = useState(() => localStorage.getItem('login-phone') ?? '+7 ');
  const [sent, setSent] = useState<PhoneStart | null>(null);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resendIn, setResendIn] = useState(0);

  useEffect(() => {
    if (resendIn <= 0) return;
    const id = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(id);
  }, [resendIn]);

  const requestCode = async () => {
    setBusy(true); setError(null);
    try {
      const r = await api<PhoneStart>('/auth/phone/start', { body: { phone } });
      localStorage.setItem('login-phone', phone);
      setSent(r); setCode(''); setResendIn(r.resendInSec);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const verify = async (value = code) => {
    if (value.length !== 4 || (sent?.isNew && !name.trim())) return;
    setBusy(true); setError(null);
    try {
      const r = await api<{ user: User }>('/auth/phone/verify', { body: { phone, code: value, firstName: name.trim() || undefined } });
      onLogin(r.user);
    } catch (e) {
      setError((e as Error).message);
      setCode('');
      setBusy(false);
    }
  };

  if (!sent) {
    return (
      <form className="form" style={{ marginTop: 0 }} onSubmit={(e) => { e.preventDefault(); void requestCode(); }}>
        <label><span>Номер телефона, привязанный к Telegram</span>
          <input className="field num" type="tel" inputMode="tel" autoComplete="tel" value={phone} autoFocus
            onChange={(e) => setPhone(e.target.value)} placeholder="+7 701 123-45-67" />
        </label>
        {error && <p style={{ color: 'var(--danger)', fontSize: 13.5, lineHeight: 1.5 }}>{error}</p>}
        <button className="btn pri lg full" disabled={busy || phone.replace(/\D/g, '').length < 10}>
          {busy ? <span className="spinner" /> : 'Получить код в Telegram'}
        </button>
      </form>
    );
  }

  return (
    <form className="form" style={{ marginTop: 0 }} onSubmit={(e) => { e.preventDefault(); void verify(); }}>
      <p style={{ fontSize: 14 }}>
        Отправили код на {sent.phone} в Telegram{sent.via === 'bot' ? ' — в чат с нашим ботом' : ' — от аккаунта «Verification Codes»'}.
      </p>
      {sent.isNew && (
        <label><span>Как вас зовут</span>
          <input className="field" value={name} maxLength={40} autoComplete="given-name" onChange={(e) => setName(e.target.value)} />
        </label>
      )}
      <label><span>Код из 4 цифр</span>
        <input className="field num" style={{ fontSize: 28, letterSpacing: '.5em', textAlign: 'center' }}
          inputMode="numeric" autoComplete="one-time-code" maxLength={4} value={code} autoFocus={!sent.isNew}
          onChange={(e) => {
            const v = e.target.value.replace(/\D/g, '').slice(0, 4);
            setCode(v);
            if (v.length === 4 && (!sent.isNew || name.trim())) void verify(v);
          }} />
      </label>
      {error && <p style={{ color: 'var(--danger)', fontSize: 13.5 }}>{error}</p>}
      <button className="btn pri lg full" disabled={busy || code.length !== 4 || (sent.isNew && !name.trim())}>
        {busy ? <span className="spinner" /> : 'Войти'}
      </button>
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="button" className="btn ghost" style={{ flex: 1 }} onClick={() => { setSent(null); setError(null); }}>Другой номер</button>
        <button type="button" className="btn ghost" style={{ flex: 1 }} disabled={resendIn > 0 || busy} onClick={requestCode}>
          {resendIn > 0 ? `Повторить через ${resendIn} с` : 'Отправить ещё раз'}
        </button>
      </div>
    </form>
  );
}
