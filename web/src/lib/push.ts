import { api } from './api';

export type PushState =
  | 'unsupported' // браузер не умеет push
  | 'ios-install' // iPhone: push работает только у приложения, добавленного на экран «Домой»
  | 'denied' // пользователь запретил уведомления в настройках браузера
  | 'off'
  | 'on';

const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

async function currentSub() {
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}

export async function pushState(): Promise<PushState> {
  if (!supported()) return isIOS() && !isStandalone() ? 'ios-install' : 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  return (await currentSub()) ? 'on' : 'off';
}

/** base64url → Uint8Array для applicationServerKey */
function keyBytes(b64: string) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

/** Включает push на этом устройстве. Вызывать по нажатию — иначе браузер не покажет запрос разрешения. */
export async function enablePush(): Promise<PushState> {
  const { publicKey } = await api<{ publicKey: string | null }>('/push');
  if (!publicKey) throw new Error('Push не настроен на сервере');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return perm === 'denied' ? 'denied' : 'off';
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  // ключ сервера сменился — старая подписка не примет сообщения
  if (sub && sub.options.applicationServerKey) {
    const old = btoa(String.fromCharCode(...new Uint8Array(sub.options.applicationServerKey)));
    const now = btoa(String.fromCharCode(...keyBytes(publicKey)));
    if (old !== now) { await sub.unsubscribe(); sub = null; }
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
  await api('/push/subscribe', { body: sub.toJSON() });
  return 'on';
}

export async function disablePush(): Promise<PushState> {
  const sub = await currentSub();
  if (sub) {
    await api('/push/unsubscribe', { body: { endpoint: sub.endpoint } }).catch(() => {});
    await sub.unsubscribe();
  }
  return 'off';
}

/** Подписка жива, а сервер мог её забыть (новая база, вход под другим аккаунтом) — напоминаем при запуске */
export async function syncPush() {
  if (!supported() || Notification.permission !== 'granted') return;
  const sub = await currentSub();
  if (sub) await api('/push/subscribe', { body: sub.toJSON() }).catch(() => {});
}

export const testPush = () => api<{ sent: number }>('/push/test', { method: 'POST' });
