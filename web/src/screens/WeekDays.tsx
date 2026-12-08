import { Icon } from '../lib/icons';
import type { DayState, Week } from '../lib/types';

const SHORT = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const FULL = ['понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота', 'воскресенье'];
const STATE_LABEL: Record<NonNullable<DayState>, string> = { logged: 'закрыт, есть записи', free: 'закрыт, без трат' };

/**
 * «Закрыто дней: X из 7». Пропуск не обнуляет счёт и не красится красным: важна частота, а не непрерывная серия.
 * Пока сегодняшний день не закрыт — две кнопки: «Ничего не покупал(а)» и «Записать».
 */
export function WeekDays({ week, busy, onNoSpend, onAdd }: { week: Week; busy: boolean; onNoSpend: () => void; onAdd: () => void }) {
  const today = week.days.find((d) => d.date === week.today);
  const todayClosed = !!today?.state;

  return (
    <section className="card wk" aria-label="Закрытые дни этой недели">
      <div className="wk-h">
        <b className="num">Закрыто дней: {week.closed} из 7</b>
        {week.best > 0 && <span className="num">Лучшая неделя — {week.best}</span>}
      </div>
      <ol className="wk-days">
        {week.days.map((d, i) => {
          const isToday = d.date === week.today;
          const cls = d.state ?? (isToday ? 'today' : d.date > week.today ? 'future' : 'open');
          const label = d.state ? STATE_LABEL[d.state] : isToday ? 'сегодня, ещё не закрыт' : d.date > week.today ? 'впереди' : 'не закрыт';
          return (
            <li key={d.date} className={cls} aria-label={`${FULL[i]}: ${label}`} aria-current={isToday ? 'date' : undefined}>
              <i aria-hidden="true">{d.state === 'logged' && <Icon name="check" size={15} />}{d.state === 'free' && <Icon name="moon" size={15} />}</i>
              <span aria-hidden="true">{SHORT[i]}</span>
            </li>
          );
        })}
      </ol>
      {todayClosed
        ? <p className="wk-note">{today!.state === 'free' ? 'Сегодня закрыт без трат — напоминаний больше не будет' : 'Сегодня закрыт'}</p>
        : (
          <div className="wk-cta">
            <button className="btn ghost" disabled={busy} onClick={onNoSpend}>Ничего не покупал(а)</button>
            <button className="btn pri" onClick={onAdd}>Записать</button>
          </div>
        )}
    </section>
  );
}
