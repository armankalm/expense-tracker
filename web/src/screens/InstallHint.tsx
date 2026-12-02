import { useEffect, useState } from 'react';
import { Icon } from '../lib/icons';

type InstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

let deferred: InstallPromptEvent | null = null;
const subs = new Set<() => void>();

/** Android/Chrome присылает событие один раз и рано — ловим его до рендера */
export function captureInstallPrompt() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as InstallPromptEvent;
    subs.forEach((fn) => fn());
  });
  window.addEventListener('appinstalled', () => { deferred = null; subs.forEach((fn) => fn()); });
}

export const isStandalone = () =>
  matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export function InstallHint({ dismissible = false }: { dismissible?: boolean }) {
  const [, force] = useState(0);
  const [hidden, setHidden] = useState(() => dismissible && localStorage.getItem('install-hint-hidden') === '1');
  useEffect(() => {
    const fn = () => force((n) => n + 1);
    subs.add(fn);
    return () => { subs.delete(fn); };
  }, []);

  if (hidden || isStandalone()) return null;
  const hide = dismissible ? () => { localStorage.setItem('install-hint-hidden', '1'); setHidden(true); } : undefined;

  if (deferred) {
    return (
      <div className="install">
        <Icon name="download" />
        <div className="t"><b>Установить на телефон</b>Откроется как приложение, без адресной строки</div>
        <button className="btn pri" onClick={async () => { await deferred?.prompt(); deferred = null; force((n) => n + 1); }}>Установить</button>
        {hide && <button className="iconbtn" aria-label="Скрыть" onClick={hide}><Icon name="x" size={18} /></button>}
      </div>
    );
  }
  if (isIOS()) {
    return (
      <div className="install">
        <Icon name="share" />
        <div className="t"><b>Добавьте на экран «Домой»</b>В Safari нажмите «Поделиться», затем «На экран „Домой“». Так приложение откроется без адресной строки, и будут работать уведомления.</div>
        {hide && <button className="iconbtn" aria-label="Скрыть" onClick={hide}><Icon name="x" size={18} /></button>}
      </div>
    );
  }
  return null;
}
