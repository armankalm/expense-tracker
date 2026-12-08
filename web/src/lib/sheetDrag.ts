import { useCallback, useRef } from 'react';

/**
 * Шторку можно стянуть вниз, как на iOS/Android: тянем — едет за пальцем, отпустили ниже порога — закрывается,
 * выше — возвращается. Жест не уходит странице, поэтому Chrome не делает «потянуть, чтобы обновить».
 * Тянуть можно, когда содержимое шторки прокручено к началу; горизонтальные свайпы (ленты чипов) не мешают.
 * Возвращает callback-ref для <section className="sheet">.
 */
export function useSheetDrag(onClose: () => void) {
  const close = useRef(onClose);
  close.current = onClose;
  const cleanup = useRef<(() => void) | null>(null);

  return useCallback((el: HTMLElement | null) => {
    cleanup.current?.();
    cleanup.current = null;
    if (!el) return;

    let x0 = 0, y0 = 0, dy = 0;
    let state: 'idle' | 'maybe' | 'drag' | 'off' = 'idle';
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const start = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!t || e.touches.length > 1) { state = 'off'; return; }
      x0 = t.clientX; y0 = t.clientY; dy = 0;
      state = el.scrollTop <= 0 ? 'maybe' : 'off';
    };
    const move = (e: TouchEvent) => {
      if (state === 'idle' || state === 'off') return;
      const t = e.touches[0];
      if (!t) return;
      dy = t.clientY - y0;
      if (state === 'maybe') {
        const dx = t.clientX - x0;
        if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) { state = 'off'; return; }
        if (dy < -6) { state = 'off'; return; } // листают содержимое вверх
        if (dy <= 6) return;
        state = 'drag';
        el.style.transition = 'none';
      }
      e.preventDefault();
      el.style.transform = `translateY(${Math.max(0, dy - 6)}px)`;
    };
    const end = () => {
      if (state === 'drag') {
        el.style.transition = reduce ? '' : 'transform 200ms cubic-bezier(.2,.8,.2,1)';
        if (dy > Math.min(140, el.offsetHeight * 0.25)) {
          el.style.transform = 'translateY(100%)';
          window.setTimeout(() => close.current(), reduce ? 0 : 180);
        } else {
          el.style.transform = '';
        }
      }
      state = 'idle';
    };

    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', end);
    cleanup.current = () => {
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', end);
    };
  }, []);
}
