/* Push-уведомления. Подключается в service worker Workbox через importScripts (vite.config.ts). */

self.addEventListener('push', (event) => {
  let msg = {};
  try { msg = event.data ? event.data.json() : {}; } catch { msg = { title: 'Общий кошелёк', body: event.data ? event.data.text() : '' }; }
  const options = {
    body: msg.body || '',
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    tag: msg.tag,
    renotify: !!msg.tag,
    lang: 'ru',
    data: { url: msg.url || '/', expenseId: msg.expenseId, actionUrls: msg.actionUrls || {} },
    actions: Array.isArray(msg.actions) ? msg.actions.slice(0, 2) : [],
  };
  event.waitUntil(self.registration.showNotification(msg.title || 'Общий кошелёк', options));
});

async function openApp(url) {
  const target = new URL(url || '/', self.location.origin).href;
  const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const win = wins.find((w) => new URL(w.url).origin === self.location.origin);
  if (win) {
    await win.focus();
    // приложение читает ?inbox=1 / ?add=1 при загрузке
    if ('navigate' in win) return win.navigate(target).catch(() => {});
    return;
  }
  return self.clients.openWindow(target);
}

self.addEventListener('notificationclick', (event) => {
  const n = event.notification;
  const { url, expenseId, actionUrls } = n.data || {};
  n.close();

  // «Ничего не покупал(а)» в напоминании: закрываем день. 'dismiss' — та же кнопка в уже доставленных старых пушах
  if (event.action === 'nospend' || event.action === 'dismiss') {
    event.waitUntil((async () => {
      try {
        const res = await fetch('/api/days/no-spend', { method: 'POST', credentials: 'same-origin' });
        if (!res.ok) throw new Error(String(res.status));
        const week = await res.json();
        await self.registration.showNotification('День закрыт', {
          body: `Без трат — ${week.closed} из 7 на этой неделе. Сегодня больше не напоминаем.`,
          icon: '/icon-192.png', tag: n.tag, silent: true,
        });
        setTimeout(() => self.registration.getNotifications({ tag: n.tag }).then((l) => l.forEach((x) => x.close())), 4000);
      } catch {
        await openApp('/');
      }
    })());
    return;
  }

  // «✓ Категория» прямо из уведомления: подтверждаем с угаданной категорией, cookie сессии уходит сама
  if (event.action === 'confirm' && expenseId) {
    event.waitUntil((async () => {
      try {
        const res = await fetch(`/api/inbox/${expenseId}/confirm`, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}', credentials: 'same-origin',
        });
        if (!res.ok && res.status !== 404) throw new Error(String(res.status));
        await self.registration.showNotification('Записано', {
          body: res.ok ? 'Трата подтверждена' : 'Уже разобрано', icon: '/icon-192.png', tag: n.tag, silent: true,
        });
        setTimeout(() => self.registration.getNotifications({ tag: n.tag }).then((l) => l.forEach((x) => x.close())), 4000);
      } catch {
        await openApp(url);
      }
    })());
    return;
  }

  // кнопка со своим адресом, например «Отметить взнос» → /?goal=…&deposit=1
  event.waitUntil(openApp((event.action && actionUrls && actionUrls[event.action]) || url));
});
