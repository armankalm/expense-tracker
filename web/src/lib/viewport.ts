/**
 * iOS (особенно 26, приложение на экране «Домой») после закрытия клавиатуры иногда не возвращает
 * высоту окна: всё, что прибито к низу (`position: fixed; bottom: 0`), — нижняя панель — повисает выше края экрана.
 * Считаем, на сколько низ видимой области ниже низа окна, и сдвигаем панель туда через --vv-shift.
 */
export function watchViewport() {
  const vv = window.visualViewport;
  const root = document.documentElement;
  const standalone = (navigator as { standalone?: boolean }).standalone === true
    || window.matchMedia('(display-mode: standalone)').matches;
  const typing = () => {
    const el = document.activeElement as HTMLElement | null;
    return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
  };

  const sync = () => {
    let shift = 0;
    if (!typing()) {
      if (vv) shift = vv.height + vv.offsetTop - window.innerHeight;
      // На весь экран (viewport-fit=cover) окно должно быть ровно с экран — если короче, это и есть «залипание»
      if (standalone) {
        const screenH = window.innerWidth > window.innerHeight ? Math.min(screen.width, screen.height) : Math.max(screen.width, screen.height);
        shift = Math.max(shift, screenH - window.innerHeight);
      }
      // сдвиг вверх — это клавиатура или панель браузера; их не догоняем
      if (shift < 0 || shift > 200) shift = 0;
    }
    root.style.setProperty('--vv-shift', `${Math.round(shift)}px`);
  };

  vv?.addEventListener('resize', sync);
  vv?.addEventListener('scroll', sync);
  window.addEventListener('resize', sync);
  window.addEventListener('orientationchange', sync);
  // клавиатура закрылась: дать iOS пересчитать окно и подтолкнуть его
  document.addEventListener('focusout', () => {
    setTimeout(() => { if (!typing()) window.scrollTo(window.scrollX, window.scrollY); sync(); }, 120);
    setTimeout(sync, 500);
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(sync, 100); });
  sync();
}
