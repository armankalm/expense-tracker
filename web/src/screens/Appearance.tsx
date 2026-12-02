import { useState } from 'react';
import { Icon } from '../lib/icons';
import { setPrefs, type Theme, usePrefs } from '../lib/prefs';

const THEMES: { id: Theme; title: string; desc: string; swatches: string[] }[] = [
  { id: 'default', title: 'Обычный', desc: 'Спокойный тёмно-синий, как в исходном макете', swatches: ['#0B1220', '#3B82F6', '#10B981', '#F1F5F9'] },
  {
    id: 'imperium', title: 'Имперская Казна',
    desc: 'Мрачная готика 41-го тысячелетия: золото, багрянец, пергамент и экран когитатора. Разделы и категории переименованы',
    swatches: ['#0B0907', '#C9A227', '#8E1B1B', '#EDE3CC'],
  },
];

export const THEME_LABEL: Record<Theme, string> = { default: 'Обычный', imperium: 'Имперская Казна' };

/** Оформление и главный экран. Настройки этого устройства: на другом телефоне можно выбрать своё. */
export function Appearance({ onBack }: { onBack: () => void }) {
  const prefs = usePrefs();
  const [loading, setLoading] = useState(false);

  const pickTheme = async (theme: Theme) => {
    if (theme === prefs.theme) return;
    setLoading(true);
    setPrefs({ theme });
    // стили темы грузятся отдельным файлом — даём им прийти, чтобы кнопка не «мигала»
    setTimeout(() => setLoading(false), 400);
  };

  return (
    <main className="view">
      <button className="back" onClick={onBack}><Icon name="chevL" size={18} /> Назад</button>
      <header className="topbar" style={{ marginTop: 0 }}><h2>Оформление</h2></header>

      <div className="sec" style={{ marginTop: 0 }}><h3>Стиль</h3>{loading && <span>загружаем…</span>}</div>
      <div role="radiogroup" aria-label="Стиль оформления">
        {THEMES.map((t) => (
          <button key={t.id} className="opt" role="radio" aria-checked={prefs.theme === t.id} onClick={() => pickTheme(t.id)}>
            <span className="rd" />
            <span>
              <b>{t.title}</b>
              <span>{t.desc}</span>
              <span className="swatchrow" aria-hidden="true">{t.swatches.map((c) => <i key={c} style={{ background: c }} />)}</span>
            </span>
          </button>
        ))}
      </div>

      <div className="sec"><h3>Главный экран</h3></div>
      <div className="list">
        <button className="tg" role="switch" aria-checked={prefs.chocolate} onClick={() => setPrefs({ chocolate: !prefs.chocolate })}>
          <span className="t">
            <b>Рулетка «Купить шоколадку?»</b>
            <span>Крутите колесо — оно решит. Если бюджет месяца почти потрачен, «да» выпадает реже</span>
          </span>
          <span className="sw" />
        </button>
      </div>

      <p className="muted" style={{ fontSize: 12, margin: '10px 2px' }}>Настройки этого устройства: на другом телефоне можно выбрать своё.</p>

      {prefs.theme === 'imperium' && (
        <p className="credits">
          Иконки темы: <a href="https://game-icons.net" target="_blank" rel="noreferrer">game-icons.net</a> — Lorc, Delapouite, Sbed,{' '}
          <a href="https://creativecommons.org/licenses/by/3.0/" target="_blank" rel="noreferrer">CC BY 3.0</a>.
          Фанатская стилизация; не связана с Games Workshop и не использует их арт, логотипы и шрифты.
        </p>
      )}
    </main>
  );
}
