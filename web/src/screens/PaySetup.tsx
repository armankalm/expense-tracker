import { useCallback, useEffect, useState } from 'react';
import { useSheetDrag } from '../lib/sheetDrag';
import { api } from '../lib/api';
import { Icon } from '../lib/icons';
import type { Account } from '../lib/types';

type Status = { connected: boolean; lastUsedAt: string | null; accountId: string | null };
type Links = { url: string; androidUrl: string };
type Platform = 'ios' | 'android';

const isAndroid = () => /android/i.test(navigator.userAgent);

/**
 * Автотраты с телефона. Одна секретная ссылка на пользователя, два адреса:
 *  - iPhone: «Команды» → автоматизация «Транзакция» отправляет сумму, продавца и карту;
 *  - Android: MacroDroid пересылает уведомление Google Wallet (или банка), сервер сам достаёт сумму и магазин.
 * Ссылку показываем один раз — в базе только хеш.
 */
export function PaySetup({ accounts, onClose, onTestSent }: { accounts: Account[]; onClose: () => void; onTestSent: () => void }) {
  const sheetRef = useSheetDrag(onClose);
  const [platform, setPlatform] = useState<Platform>(isAndroid() ? 'android' : 'ios');
  const [status, setStatus] = useState<Status | null>(null);
  const [links, setLinks] = useState<Links | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [testing, setTesting] = useState<string | null>(null);

  const refresh = useCallback(() => api<Status>('/settings/hooks/applepay').then(setStatus).catch(() => {}), []);
  useEffect(() => { void refresh(); }, [refresh]);

  // Пока шторка открыта, ждём первую оплату, чтобы показать «работает»
  useEffect(() => {
    if (!status?.connected) return;
    const id = setInterval(refresh, 5000);
    return () => clearInterval(id);
  }, [status?.connected, refresh]);

  const url = links ? (platform === 'ios' ? links.url : links.androidUrl) : null;

  const createLink = async () => {
    setLinks(await api<Links>('/settings/hooks/applepay/token', { method: 'POST' }));
    setTesting(null);
    void refresh();
  };

  const copy = async (text: string, what: string) => {
    await navigator.clipboard.writeText(text);
    setCopied(what);
    setTimeout(() => setCopied(null), 2000);
  };

  // Тест делает то же, что автоматизация на телефоне
  const sendTest = async () => {
    if (!url) return;
    setTesting('Отправляем…');
    try {
      const res = platform === 'ios'
        ? await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ amount: '1 990,00 ₸', merchant: 'Тестовая покупка', card: 'Проверка' }),
        })
        : await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'text/plain; charset=utf-8' },
          body: 'Google Wallet\nТестовая покупка\n₸1 990,00 с картой Visa •••• 4242',
        });
      setTesting(await res.text());
      onTestSent();
      void refresh();
    } catch {
      setTesting('Не удалось отправить');
    }
  };

  const disconnect = async () => {
    await api('/settings/hooks/applepay/token', { method: 'DELETE' });
    setLinks(null);
    void refresh();
  };

  const setAccount = async (accountId: string) => {
    await api('/settings/hooks/applepay', { method: 'PUT', body: { accountId } });
    void refresh();
  };

  const last = status?.lastUsedAt ? new Date(status.lastUsedAt) : null;
  const androidBody = '{app_name}\n{not_title}\n{notification}';

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <section ref={sheetRef} className="sheet" role="dialog" aria-modal="true" aria-label="Автотраты с телефона">
        <div className="grab" />
        <div className="sh-head">
          <h3 style={{ fontSize: 18, fontWeight: 800 }}>Траты из Apple Pay и Google Pay</h3>
          <button className="iconbtn" aria-label="Закрыть" onClick={onClose}><Icon name="x" size={18} /></button>
        </div>

        <div className="seg" role="group" aria-label="Телефон" style={{ marginTop: 10 }}>
          <button aria-pressed={platform === 'ios'} onClick={() => { setPlatform('ios'); setTesting(null); }}>iPhone · Apple Pay</button>
          <button aria-pressed={platform === 'android'} onClick={() => { setPlatform('android'); setTesting(null); }}>Android · Google Pay</button>
        </div>

        <p className="note" style={{ margin: '10px 2px 12px' }}>
          {platform === 'ios'
            ? 'После каждой оплаты iPhone сам отправит сумму и магазин сюда. Нужен iOS 17 или новее.'
            : 'После оплаты телефоном Google Wallet (или ваш банк) показывает уведомление. Приложение MacroDroid перешлёт его сюда, а мы достанем сумму и магазин.'}
          {' '}Трата попадёт во «Входящие», а бот пришлёт сообщение — подтвердить можно одним касанием.
        </p>

        <label className="form" style={{ marginTop: 0 }}>
          <span>Счёт для автотрат (бот пишет туда же)</span>
          <select className="field" value={status?.accountId ?? ''} onChange={(e) => setAccount(e.target.value)}>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}{a.type === 'personal' ? ' (личный)' : ''}</option>)}
          </select>
        </label>

        {status?.connected && !links && (
          <div className={`hookstat ${last ? 'ok' : ''}`}>
            <Icon name={last ? 'check' : 'clock'} size={18} />
            {last
              ? `Работает. Последняя оплата: ${last.toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`
              : 'Ссылка создана, ждём первую оплату…'}
          </div>
        )}

        {url ? (
          <div className="hooklink">
            <span className="muted" style={{ fontSize: 12.5, fontWeight: 700 }}>
              Ссылка для {platform === 'ios' ? 'iPhone' : 'Android'} — скопируйте сейчас, второй раз её не показать
            </span>
            <code>{url}</code>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn pri" style={{ flex: 1 }} onClick={() => copy(url, 'url')}>
                <Icon name={copied === 'url' ? 'check' : 'copy'} size={18} /> {copied === 'url' ? 'Скопировано' : 'Скопировать'}
              </button>
              <button className="btn ghost" onClick={sendTest}>Проверить</button>
            </div>
            {testing && <span className="muted" style={{ fontSize: 13 }}>{testing}</span>}
            <span className="muted" style={{ fontSize: 12 }}>
              Для {platform === 'ios' ? 'Android' : 'iPhone'} переключите вкладку выше — там своя ссылка с тем же ключом.
            </span>
          </div>
        ) : (
          <button className="btn pri lg full" style={{ marginTop: 12 }} onClick={createLink}>
            <Icon name="link" size={18} /> {status?.connected ? 'Создать новую ссылку' : 'Создать ссылку'}
          </button>
        )}
        {status?.connected && !links && (
          <p className="muted" style={{ fontSize: 12.5, marginTop: 6 }}>Новая ссылка отключит старую — автоматизацию на телефоне придётся обновить.</p>
        )}

        {platform === 'ios' ? (
          <>
            <div className="sec"><h3>Настройка на iPhone</h3><span>2 минуты</span></div>
            <video className="howto" src="/videos/applepay-setup.mp4" poster="/videos/applepay-setup.jpg"
              controls playsInline preload="none" aria-label="Видеоинструкция: настройка «Команд» для Apple Pay">
              <track kind="subtitles" src="/videos/applepay-setup.ru.vtt" srcLang="ru" label="Русские" default />
            </video>
            <ol className="steps">
              <li>
                Откройте приложение «Команды» → <b>«Автоматизация»</b> → «+» (или «Новая автоматизация»).
                В iOS 26 это строка «Автоматизация» в «Медиатеке», в iOS 17–18 — вкладка внизу экрана.
                Не «Быстрые команды»: обычная команда сама после оплаты не запустится.
              </li>
              <li>
                В списке событий найдите <b>«Транзакция»</b> (Transaction): прокрутите вниз или наберите «Транзакция» в поиске сверху.
                В iOS 26 событие выглядит как <b>«При поднесении любой карты к считывателю»</b>.
                Отметьте свои карты, выберите «Запускать сразу» (Run Immediately) → «Далее».
              </li>
              <li>«Новая пустая автоматизация» → «Добавить действие» → найдите «Получить содержимое URL» (Get Contents of URL).</li>
              <li>В поле URL вставьте ссылку. Нажмите стрелку «›»: Метод — <b>POST</b>, Тело запроса — <b>JSON</b>.</li>
              <li>
                Добавьте три поля типа «Текст». Имя слева, справа — переменная «Входные данные команды», нажмите на неё и выберите свойство:
                <br /><b>amount</b> → «Сумма» (Amount)
                <br /><b>merchant</b> → «Продавец» (Merchant)
                <br /><b>card</b> → «Карта или пропуск» (Card or Pass)
                <br /><span className="muted">Значение справа должно стать синим «пузырём» переменной. Если набрать слово «Сумма» буквами —
                придёт само слово, и во «Входящих» будет «Продавец» без суммы. Чтобы вставить переменную: нажмите на поле значения
                → над клавиатурой «Входные данные команды» → нажмите на появившийся пузырь → выберите свойство.</span>
              </li>
              <li>Сохраните. Оплатите что-нибудь через Apple Pay — трата появится во «Входящих».</li>
            </ol>
            <p className="note" style={{ marginTop: 12 }}>
              Иногда iOS не запускает автоматизацию или присылает оплату без суммы — это известная особенность «Команд».
              Такие траты можно внести вручную через «+».
            </p>
            <p className="note" style={{ marginTop: 8 }}>
              <b>Нет «Транзакции» в списке?</b> Событие появляется, только если в Apple Wallet добавлена карта для Apple Pay.
              Если банк присылает SMS о покупках, подойдёт событие «Сообщение»: отправитель — банк, текст содержит «Покупка»,
              действие «Получить содержимое URL» на ссылку с вкладки Android (POST, тело — «Файл»/текст: «Входные данные команды»).
              Сервер сам достанет сумму и магазин из текста SMS.
            </p>
          </>
        ) : (
          <>
            <div className="sec"><h3>Настройка на Android</h3><span>5 минут</span></div>
            <video className="howto" src="/videos/android-setup.mp4" poster="/videos/android-setup.jpg"
              controls playsInline preload="none" aria-label="Видеоинструкция: настройка MacroDroid">
              <track kind="subtitles" src="/videos/android-setup.ru.vtt" srcLang="ru" label="Русские" default />
            </video>
            <ol className="steps">
              <li>
                Проверьте, что Google Wallet показывает уведомление после оплаты: Google Wallet → профиль → «Настройки» → «Уведомления» → «Покупки» включены.
                Если ваш банк не передаёт покупки в Wallet — подойдёт уведомление самого банка.
              </li>
              <li>Установите <b>MacroDroid</b> из Google Play и дайте ему доступ к уведомлениям (приложение попросит само).</li>
              <li>
                «Добавить макрос» → в блоке «Триггеры» «+» → найдите «Уведомление» → «Получено уведомление» → OK.
                Кнопкой справа от «Все приложения» выберите приложение банка (например, <b>Kaspi.kz</b>) и/или <b>Google Кошелек</b>,
                содержимое текста — «Любой тип» → OK.
              </li>
              <li>
                В блоке «Действия» «+» → «Взаимодействие с сетью» → «HTTP-запрос». Вкладка «Параметры запроса»: метод <b>POST</b>, URL-адрес — ваша ссылка.
                Вкладка «Тело сообщения»: тип <b>text/plain</b>, «Текст», ровно три строки. Метки вставляйте кнопкой «…»:
                «Имя приложения уведомления», «Заголовок уведомления», «Текст уведомления». Должно получиться так:
                <code className="codeblock">{androidBody}</code>
                <button className="btn ghost" style={{ marginTop: 6 }} onClick={() => copy(androidBody, 'body')}>
                  <Icon name={copied === 'body' ? 'check' : 'copy'} size={16} /> {copied === 'body' ? 'Скопировано' : 'Скопировать тело'}
                </button>
                <p className="note" style={{ marginTop: 6 }}>
                  Если во «Входящих» вместо магазина видна сама метка, например {'{not_title}'}, — MacroDroid её не узнал.
                  Удалите её и вставьте заново кнопкой «…» → «Заголовок уведомления».
                </p>
              </li>
              <li>
                Нажмите галочку, введите название макроса и вернитесь назад — макрос сохранится.
                Затем «Настройки» → «Приложения» → MacroDroid → «Расход заряда приложением» → включите «Разрешить использование в фоновом режиме».
              </li>
              <li>Оплатите что-нибудь телефоном — трата появится во «Входящих».</li>
            </ol>
            <p className="note" style={{ marginTop: 12 }}>
              Мы пропускаем уведомления без суммы, возвраты, пополнения и коды подтверждения. Если покупка пришла и от Google Wallet, и от банка, запишем её один раз.
              Вместо MacroDroid подойдёт Tasker или любое приложение, которое умеет переслать уведомление POST-запросом в том же формате.
            </p>
          </>
        )}

        {status?.connected && (
          <button className="btn danger full" style={{ marginTop: 8 }} onClick={disconnect}>Отключить автотраты</button>
        )}
      </section>
    </>
  );
}
