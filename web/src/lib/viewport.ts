/**
 * iOS (особенно 26, приложение на экране «Домой») после закрытия клавиатуры иногда не возвращает
 * высоту окна: всё, что прибито к низу (`position: fixed; bottom: 0`), — нижняя панель — повисает выше края экрана.
 * Считаем, на сколько низ видимой области ниже низа окна, и сдвигаем панель туда через --vv-shift.
 */
export function watchViewport() {
  const vv = window.visualViewport;
  const root = document.documentElement;
  const typing = () => {
    const el = document.activeElement as HTMLElement | null;
    return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
  };

  const sync = () => {
    let shift = 0;
    if (!typing()) {
      // Высоту экрана не сравниваем: на Android и при обычной строке состояния она законно больше окна
      if (vv) shift = vv.height + vv.offsetTop - window.innerHeight;
      // сдвиг вверх — это клавиатура или панель браузера; их не догоняем
      if (shift < 0 || shift > 120) shift = 0;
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
