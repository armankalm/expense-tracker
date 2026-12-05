import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { Icon } from '../lib/icons';
import { tt } from '../lib/themed';
import { disablePush, enablePush, type PushState, pushState, testPush } from '../lib/push';

export type ReminderMode = 'smart' | 'hourly' | 'evening' | 'off';
export type ReminderSettings = {
  mode: ReminderMode; autoBank: boolean; quiet: boolean; skip: boolean; evening: boolean; family: boolean; telegram: boolean; digest: boolean;
};
export type RemindersInfo = { settings: ReminderSettings; timezone: string; hasTelegram: boolean; pushEnabled: boolean; botUrl: string };

const PUSH_NOTE: Record<PushState, string> = {
  on: 'Уведомления приходят на этот телефон',
  off: 'Выключены на этом устройстве',
  denied: 'Запрещены в настройках браузера — разрешите уведомления для сайта',
  'ios-install': 'На iPhone: Поделиться → «На экран Домой», откройте оттуда и включите здесь',
  unsupported: 'Этот браузер не поддерживает push',
};

export const REMINDER_LABEL: Record<ReminderMode, string> = {
  smart: 'Умные — только по поводу',
  hourly: 'Каждый час (9:00–22:00)',
  evening: 'Один раз вечером',
  off: 'Выключены',
};

function estimate(s: ReminderSettings): [string, string] {
  if (s.mode === 'hourly') return [s.skip ? '4–8' : '13', 'в день. Тихие часы и «пропуск, если уже вносили» убирают лишние.'];
  if (s.mode === 'evening') return ['1', 'в день, в 21:00 — итог дня и то, что не разобрано.'];
  if (s.mode === 'off') return ['0', s.evening ? 'плановых напоминаний; вечером — только если остались входящие.' : 'напоминаний. Пишем только об оплатах Apple Pay и Google Pay.'];
  return ['2–3', 'в день. Пишем, только когда что-то случилось: пришла оплата с телефона или вы 3+ часа не вносили траты днём.'];
}

/** Уведомления: push на этот телефон и/или Telegram-бот; здесь — каналы и настройки */
export function Reminders({ info, onBack, onSaved }: { info: RemindersInfo | null; onBack: () => void; onSaved: (i: RemindersInfo) => void }) {
  const [s, setS] = useState<ReminderSettings | null>(info?.settings ?? null);
  useEffect(() => { if (info) setS(info.settings); }, [info]);
  const [push, setPush] = useState<PushState | null>(null);
  const [pushMsg, setPushMsg] = useState<string | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  useEffect(() => { void pushState().then(setPush).catch(() => setPush('unsupported')); }, []);

  const togglePush = async () => {
    if (pushBusy || !push || push === 'unsupported' || push === 'ios-install') return;
    setPushBusy(true);
    setPushMsg(null);
    try {
      const next = push === 'on' ? await disablePush() : await enablePush();
      setPush(next);
      if (next === 'on') {
        const { sent } = await testPush();
        setPushMsg(sent ? 'Готово — отправили проверочное уведомление' : 'Подписались, но уведомление не ушло. Попробуйте ещё раз');
      }
    } catch (e) {
      setPushMsg(e instanceof Error ? e.message : 'Не получилось включить');
    } finally {
      setPushBusy(false);
    }
  };

  // Часовой пояс телефона — чтобы «21:00» было по местному времени
  useEffect(() => {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (info && tz && tz !== info.timezone) void api('/settings/reminders', { method: 'PUT', body: { timezone: tz } }).catch(() => {});
  }, [info]);

  const update = async (patch: Partial<ReminderSettings>) => {
    if (!s || !info) return;
    setS({ ...s, ...patch });
    try {
      const r = await api<{ settings: ReminderSettings; timezone: string }>('/settings/reminders', { method: 'PUT', body: patch });
      onSaved({ ...info, ...r });
    } catch {
      setS(s);
    }
  };

  const opt = (id: ReminderMode, t: string, d: string, rec?: boolean) => (
    <button key={id} className="opt" role="radio" aria-checked={s?.mode === id} onClick={() => update({ mode: id })}>
      <span className="rd" />
      <span><b>{t}{rec && <em className="rec">рекомендуем</em>}</b><span>{d}</span></span>
    </button>
  );
  const tg = (k: Exclude<keyof ReminderSettings, 'mode'>, t: string, d: string) => (
    <button key={k} className="tg" role="switch" aria-checked={!!s?.[k]} onClick={() => update({ [k]: !s?.[k] })}>
      <span className="t"><b>{t}</b><span>{d}</span></span><span className="sw" />
    </button>
  );

  const [n, txt] = s ? estimate(s) : ['', ''];

  const [digestBusy, setDigestBusy] = useState(false);
  const [digestMsg, setDigestMsg] = useState<string | null>(null);
  const testDigest = async () => {
    setDigestBusy(true);
    setDigestMsg(null);
    try {
      const r = await api<{ sent: boolean }>('/settings/digest/test', { method: 'POST' });
      setDigestMsg(r.sent ? 'Отправили — проверьте уведомления' : 'На прошлой неделе трат не было — присылать нечего');
    } catch (e) {
      setDigestMsg(e instanceof Error ? e.message : 'Не получилось');
    } finally {
      setDigestBusy(false);
    }
  };

  return (
    <main className="view">
      <button className="back" onClick={onBack}><Icon name="chevL" size={18} /> Назад</button>
      <header className="topbar" style={{ marginTop: 0 }}><h2>{tt('reminders')}</h2></header>

      {s && info && <>
        <div className="sec" style={{ marginTop: 0 }}><h3>Куда присылать</h3></div>
        <div className="list">
          {info.pushEnabled && (
            <button className="tg" role="switch" aria-checked={push === 'on'} disabled={pushBusy || push === 'unsupported' || push === 'ios-install'} onClick={togglePush}>
              <span className="t"><b>Push на этот телефон</b><span>{push ? PUSH_NOTE[push] : '…'}</span></span><span className="sw" />
            </button>
          )}
          {info.hasTelegram && (
            <button className="tg" role="switch" aria-checked={s.telegram} onClick={() => update({ telegram: !s.telegram })}>
              <span className="t"><b>Telegram-бот</b><span>{s.telegram ? 'Дублируем в чат с ботом' : 'Только если push не дошёл ни до одного устройства'}</span></span><span className="sw" />
            </button>
          )}
        </div>
        {pushMsg && <p className="muted" style={{ fontSize: 12.5, margin: '8px 2px 0' }}>{pushMsg}</p>}
        {!info.hasTelegram && push !== 'on' && (
          <div className="inote warn" style={{ marginTop: 10 }}>
            <Icon name="alert" size={16} />
            <span>Пока уведомлениям некуда приходить. Включите push выше или <a href={info.botUrl} target="_blank" rel="noreferrer">откройте бота</a> и отправьте /start, затем /phone.</span>
          </div>
        )}
      </>}

      {s && <>
        <div className="sec"><h3>Когда</h3></div>
        <div className="est"><b className="num">{n}</b><span>{txt}</span></div>
        <div role="radiogroup" aria-label="Режим напоминаний">
          {opt('smart', 'Умные', 'После оплаты Apple Pay / Google Pay и если 3+ часа тишины в обычное для трат время. Не больше 3 в день.', true)}
          {opt('hourly', 'Каждый час', 'С быстрыми кнопками из ваших частых трат и «Ничего не покупал». Для тех, кто платит наличными.')}
          {opt('evening', 'Вечерний итог', 'Одно сообщение в 21:00: итог дня и сколько не разобрано.')}
          {opt('off', 'Выключить', 'Только сообщения об оплатах с телефона — если включено ниже.')}
        </div>

        <div className="sec"><h3>Тонкая настройка</h3></div>
        <div className="list">
          {tg('autoBank', 'Подтверждать оплату из сообщения', 'Пришла оплата Apple Pay / Google Pay → уведомление «7 460 ₸ · Продукты?» с кнопкой ✓')}
          {tg('quiet', 'Тихие часы 22:00–09:00', 'Ночью и рано утром не беспокоим')}
          {tg('skip', 'Пропускать, если уже вносили', 'Не напоминать час после последней траты')}
          {tg('evening', 'Вечерний разбор входящих', 'В 21:00, если остались неподтверждённые')}
          {tg('family', 'Сообщать о тратах в общих счетах', 'Выключено, чтобы не спамить — всё видно в ленте')}
          {tg('digest', 'Итоги недели', 'В понедельник в 10:00: сколько потратили, что выросло, сравнение с прошлой неделей')}
        </div>
        {s.digest && (
          <button className="btn ghost" style={{ marginTop: 10, minHeight: 40, fontSize: 13.5 }} disabled={digestBusy} onClick={testDigest}>
            <Icon name="send" size={16} /> Прислать итоги прошлой недели сейчас
          </button>
        )}
        {digestMsg && <p className="muted" style={{ fontSize: 12.5, margin: '8px 2px 0' }}>{digestMsg}</p>}
        <p className="muted" style={{ fontSize: 12, margin: '10px 2px' }}>Время — по часовому поясу телефона: {info?.timezone}</p>
      </>}
    </main>
  );
}
