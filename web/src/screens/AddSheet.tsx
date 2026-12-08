import { useEffect, useMemo, useRef, useState } from 'react';
import { useSheetDrag } from '../lib/sheetDrag';
import { api } from '../lib/api';
import { currencySymbol, money, num, tint } from '../lib/format';
import { Icon } from '../lib/icons';
import { dequeue, enqueue } from '../lib/queue';
import { guessCategory, parseQuickLine, parseReceiptQr } from '../lib/quick';
import { goalLeft, goalPct, isAchieved } from '../lib/goals';
import type { Account, Category, Expense, Goal, GoalHints, SkipPreset, User } from '../lib/types';
import { AccountPicker } from './AccountPicker';
import { CategoryEditor } from './Categories';
import type { EntryResult } from './GoalDetail';
import { GoalCover } from './Goals';
import { Avatar } from './Home';
import type { ToastData } from './Toast';

/** milestone — пройденная веха цели (показать экран вехи); goalsChanged — перечитать цели */
export type SheetResult = { toast: ToastData; milestone?: { goal: Goal; value: number }; goalsChanged?: boolean };

type Props = {
  me: User;
  accounts: Account[];
  initialAccountId: string;
  editing?: Expense;
  /** Заготовка комментария, например «шоколадка» из рулетки на главной */
  presetNote?: string;
  recent: Expense[];
  loadCats: (accountId: string, force?: boolean) => Promise<Category[]>;
  onClose: () => void;
  onDone: (r: SheetResult) => void;
  onNewAccount: () => void;
  /** «Не купил»: сумма отказа от покупки уходит в цель счёта */
  mode?: 'expense' | 'skip';
  goals: Goal[];
  presetGoalId?: string;
  onCreateGoal: (accountId: string) => void;
};

const MAX_DIGITS = 12;
const SHOWN_CHIPS = 7;

type SpeechRec = { lang: string; interimResults: boolean; start: () => void; stop: () => void; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null; onend: (() => void) | null; onerror: (() => void) | null };
const SpeechRecognition = (window as unknown as { SpeechRecognition?: new () => SpeechRec; webkitSpeechRecognition?: new () => SpeechRec })
  .SpeechRecognition ?? (window as unknown as { webkitSpeechRecognition?: new () => SpeechRec }).webkitSpeechRecognition;
const hasBarcode = 'BarcodeDetector' in window && !!navigator.mediaDevices?.getUserMedia;

export const visibleTo = (a: Account) => (a.type === 'shared' ? `видят ${a.members.length}` : 'видите только вы');

/**
 * Ввод траты как в макете: цифры → нажатие на категорию сразу сохраняет.
 * Кнопки «Сохранить» нет; ошибку исправляют через «Отменить» в тосте.
 */
export function AddSheet({ me, accounts, initialAccountId, editing, presetNote, recent, loadCats, onClose, onDone, onNewAccount, ...p }: Props) {
  const [accountId, setAccountId] = useState(initialAccountId);
  const [mode, setMode] = useState<'expense' | 'skip'>(editing ? 'expense' : p.mode ?? 'expense');
  const [goalId, setGoalId] = useState<string | null>(p.presetGoalId ?? null);
  const [presets, setPresets] = useState<SkipPreset[]>([]);
  const sheetRef = useSheetDrag(onClose);
  const catsRef = useSheetDrag(() => setPicker(null));
  const [digits, setDigits] = useState(editing ? String(editing.amount) : '');
  const [note, setNote] = useState(editing?.note ?? presetNote ?? '');
  const [paidBy, setPaidBy] = useState(editing?.paidBy ?? me.id);
  const [spentAt, setSpentAt] = useState<Date | null>(null);
  const [source, setSource] = useState<'manual' | 'qr'>('manual');
  const [cats, setCats] = useState<Category[]>([]);
  const [shake, setShake] = useState(0);
  const [hint, setHint] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [picker, setPicker] = useState<'acct' | 'cats' | 'newCat' | null>(null);
  const [newCatId, setNewCatId] = useState<string | null>(null);
  const [sim, setSim] = useState<'voice' | 'qr' | null>(null);

  const account = accounts.find((a) => a.id === accountId)!;
  const amount = Number(digits || 0);
  const sym = currencySymbol(account.currency);

  useEffect(() => { void loadCats(accountId).then(setCats).catch(() => setCats([])); }, [accountId, loadCats]);

  // «Не купил»: цели этого счёта и частые траты — сумма в одно касание
  const accountGoals = p.goals.filter((g) => g.accountId === accountId && !isAchieved(g));
  const goal = accountGoals.find((g) => g.id === goalId) ?? accountGoals[0] ?? null;
  useEffect(() => {
    if (mode !== 'skip') return;
    void api<GoalHints>('/goals/hints', { query: { accountId } }).then((h) => setPresets(h.presets)).catch(() => setPresets([]));
  }, [mode, accountId]);

  const saveSkip = async () => {
    if (!amount) { setShake((n) => n + 1); setHint('Сначала введите сумму или выберите покупку'); return; }
    if (!goal || busy) return;
    setBusy(true);
    const id = crypto.randomUUID();
    try {
      const r = await api<EntryResult>(`/goals/${goal.id}/entries`, { body: { id, kind: 'skip', amount } });
      const g = r.goal;
      onDone({
        goalsChanged: true,
        milestone: r.milestone ? { goal: g, value: r.milestone } : undefined,
        toast: {
          text: `+${money(amount, g.currency)} в «${g.name}»`,
          sub: `Теперь ${Math.floor(goalPct(g))}% · ещё ${money(goalLeft(g), g.currency)}`,
          undo: async () => {
            await api(`/goals/${g.id}/entries/${id}`, { method: 'DELETE' }).catch(() => {});
            onDone({ toast: { text: 'Отменено' }, goalsChanged: true });
          },
        },
      });
    } catch (e) {
      setBusy(false);
      onDone({ toast: { text: 'Не сохранилось', sub: (e as Error).message, error: true } });
    }
  };
  useEffect(() => { if (!account.members.some((m) => m.id === paidBy)) setPaidBy(me.id); }, [account, paidBy, me.id]);

  // Подсказка: 2 категории, которые чаще всего выбирали в это же время суток
  const predicted = useMemo(() => {
    const h = new Date().getHours();
    const score = new Map<string, number>();
    for (const e of recent) {
      if (e.accountId !== accountId) continue;
      const diff = Math.abs(new Date(e.spentAt).getHours() - h);
      if (Math.min(diff, 24 - diff) <= 2) score.set(e.categoryId, (score.get(e.categoryId) ?? 0) + 1);
    }
    return [...score.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
  }, [recent, accountId]);

  // Порядок чипов как в макете: только что созданная, 2 подсказки, свои, остальные подсказки, стандартные. Показываем 7.
  const shown = useMemo(() => {
    const order: Category[] = [];
    const push = (c?: Category) => { if (c && !order.includes(c)) order.push(c); };
    const byId = (id: string | null | undefined) => cats.find((c) => c.id === id);
    push(byId(editing?.categoryId));
    push(byId(newCatId));
    predicted.slice(0, 2).forEach((id) => push(byId(id)));
    cats.filter((c) => c.ownerId).forEach(push);
    predicted.forEach((id) => push(byId(id)));
    cats.forEach(push);
    return order.slice(0, SHOWN_CHIPS);
  }, [cats, predicted, newCatId, editing?.categoryId]);
  const pred = new Set(predicted.slice(0, 2));

  const press = (k: string) => {
    setHint(null);
    setDigits((d) => {
      if (k === '⌫') return d.slice(0, -1);
      const next = (d + k).replace(/^0+/, '');
      return next.length > MAX_DIGITS ? d : next;
    });
  };

  // Ввод с физической клавиатуры, когда фокус не в текстовом поле
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && picker) { setPicker(picker === 'newCat' ? 'cats' : null); return; }
      if ((e.target as HTMLElement).tagName === 'INPUT' || picker) return;
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') press('⌫');
      else if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, picker]);

  const save = async (category: Category, sum = amount, text = note) => {
    if (!sum) { setShake((n) => n + 1); setHint('Сначала введите сумму'); return; }
    if (busy) return;
    setBusy(true);
    const label = `${category.name} · ${money(sum, account.currency)}`;
    try {
      if (editing) {
        await api(`/expenses/${editing.id}`, {
          method: 'PATCH', body: { amount: sum, categoryId: category.id, note: text.trim() || null, paidBy, accountId },
        });
        onDone({ toast: { text: 'Изменено', sub: label } });
        return;
      }
      const item = {
        id: crypto.randomUUID(), accountId, categoryId: category.id, amount: sum,
        note: text.trim() || null, paidBy, spentAt: (spentAt ?? new Date()).toISOString(), source,
      };
      const online = await enqueue(item);
      onDone({
        toast: {
          text: online ? label : `${label} — сохранено на телефоне`,
          sub: online ? `→ ${account.name} · ${visibleTo(account)}` : 'отправим, когда появится сеть',
          undo: async () => {
            dequeue(item.id);
            if (online) await api(`/expenses/${item.id}`, { method: 'DELETE' }).catch(() => {});
            onDone({ toast: { text: 'Трата отменена' } });
          },
        },
      });
    } catch (e) {
      setBusy(false);
      onDone({ toast: { text: 'Не сохранилось', sub: (e as Error).message, error: true } });
    }
  };

  const remove = async () => {
    if (!editing) return;
    await api(`/expenses/${editing.id}`, { method: 'DELETE' });
    onDone({
      toast: {
        text: 'Трата удалена',
        undo: async () => {
          await api('/expenses', { body: { ...editing, source: 'manual' } }).catch(() => {});
          onDone({ toast: { text: 'Восстановлено' } });
        },
      },
    });
  };

  // Голос: «такси три тысячи двести» — браузер отдаёт цифрами, дальше та же логика, что у быстрой строки
  const recRef = useRef<SpeechRec | null>(null);
  const startVoice = () => {
    if (!SpeechRecognition) return;
    const rec = new SpeechRecognition();
    rec.lang = 'ru-RU';
    rec.interimResults = false;
    rec.onresult = (e) => {
      const said = e.results[0]?.[0]?.transcript ?? '';
      const parsed = parseQuickLine(said);
      if (!parsed) { setHint(`Не расслышал сумму: «${said}»`); return; }
      setDigits(String(parsed.amount));
      setNote(parsed.text);
      const cat = guessCategory(parsed.text, cats);
      if (cat) void save(cat, parsed.amount, parsed.text);
      else setHint(`«${parsed.text || said}» — выберите категорию`);
    };
    rec.onerror = () => setHint('Не получилось распознать — попробуйте ещё раз');
    rec.onend = () => setSim(null);
    recRef.current = rec;
    setSim('voice');
    rec.start();
  };
  useEffect(() => () => recRef.current?.stop(), []);

  const onQr = (raw: string) => {
    setSim(null);
    const r = parseReceiptQr(raw);
    if (!r) { setHint('Это не QR фискального чека'); return; }
    setDigits(String(r.amount));
    if (r.at) setSpentAt(r.at);
    setSource('qr');
    setHint(`Из чека: ${num(r.amount)} ${sym} — выберите категорию`);
  };


  return (
    <>
      <div className="scrim" onClick={onClose} />
      <section ref={sheetRef} className="sheet" role="dialog" aria-modal="true" aria-label={editing ? 'Изменить трату' : mode === 'skip' ? 'Не купил — отложить в цель' : 'Новая трата'}>
        {sim === 'voice' && (
          <div className="overlay-sim" onClick={() => recRef.current?.stop()}>
            <div className="wave" aria-hidden="true"><i /><i /><i /><i /><i /></div>
            <b style={{ fontSize: 18 }}>Слушаю…</b>
            <span className="muted" style={{ fontSize: 14 }}>Скажите, например: «такси три тысячи двести»</span>
          </div>
        )}
        {sim === 'qr' && <QrScan onResult={onQr} onClose={() => setSim(null)} />}

        <div className="grab" />
        <div className="sh-head">
          <button className="pill" style={{ maxWidth: 190 }} aria-haspopup="dialog" onClick={() => setPicker('acct')}>
            <span style={{ color: account.color, display: 'flex' }}><Icon name={account.icon} size={16} /></span>
            <span className="ell">{account.name}</span><Icon name="chevD" size={16} />
          </button>
          <div style={{ display: 'flex', gap: 6 }}>
            {!editing && mode === 'expense' && SpeechRecognition && <button className="pill" aria-label="Голосом" onClick={startVoice}><Icon name="mic" size={16} /></button>}
            {!editing && mode === 'expense' && hasBarcode && <button className="pill" aria-label="Сканировать чек" onClick={() => setSim('qr')}><Icon name="qr" size={16} /></button>}
            {editing && <button className="pill" aria-label="Удалить трату" onClick={remove}><Icon name="trash" size={16} /></button>}
            <button className="pill" aria-label="Закрыть" onClick={onClose}><Icon name="x" size={16} /></button>
          </div>
        </div>

        {!editing && (
          <div className="seg g-mode" role="group" aria-label="Что записать">
            <button aria-pressed={mode === 'expense'} onClick={() => { setMode('expense'); setHint(null); }}>Трата</button>
            <button aria-pressed={mode === 'skip'} onClick={() => { setMode('skip'); setHint(null); }}>Не купил</button>
          </div>
        )}

        <div className="amount">
          <div key={shake} className={`v num ${amount ? '' : 'zero'} ${shake ? 'shake' : ''}`} aria-live="polite">
            {num(amount)} {sym}
          </div>
          <div className="hint">{hint ?? (mode === 'skip'
            ? `Сумма уйдёт в цель${account.type === 'shared' ? `. Участники «${account.name}» увидят только сумму` : ''}`
            : amount ? 'Нажмите на категорию — трата сохранится' : 'Введите сумму, затем нажмите категорию — и готово')}</div>
        </div>

        {mode === 'skip' && (
          <>
            {presets.length > 0 && (
              <div className="g-presets" role="group" aria-label="От чего отказались — частые траты">
                {presets.map((pr) => (
                  <button key={`${pr.categoryId}:${pr.amount}`} className="g-preset" aria-pressed={amount === pr.amount && note === pr.name}
                    onClick={() => { setDigits(String(pr.amount)); setNote(pr.name); setHint(null); }}>
                    <span className="ci" style={{ background: tint(pr.color, 0.16), color: pr.color }}><Icon name={pr.icon} size={18} /></span>
                    <span style={{ minWidth: 0 }}><b>{pr.name}</b><span className="num">{money(pr.amount, account.currency)}</span></span>
                  </button>
                ))}
              </div>
            )}
            {accountGoals.length > 0 ? (
              <>
                <span className="g-lbl">В какую цель{account.type === 'shared' ? ` «${account.name}»` : ''}</span>
                <div className="g-pick" role="radiogroup" aria-label="Цель">
                  {accountGoals.map((g) => (
                    <button key={g.id} className="g-opt" role="radio" aria-checked={goal?.id === g.id} onClick={() => setGoalId(g.id)}>
                      <GoalCover g={g} size={17} /><b>{g.name}</b><span className="num">{Math.floor(goalPct(g))}%</span><span className="g-radio" />
                    </button>
                  ))}
                </div>
                <button className="btn ok lg full" style={{ marginTop: 12 }} disabled={busy || !goal} onClick={saveSkip}>
                  {amount && goal ? `Отложить ${money(amount, account.currency)} в «${goal.name}»` : 'Отложить в цель'}
                </button>
              </>
            ) : (
              <div className="g-cta" style={{ marginTop: 12 }}>
                <span className="cico" style={{ background: 'rgba(16,185,129,.16)', color: '#6EE7B7' }}><Icon name="target" /></span>
                <span className="t"><b>В «{account.name}» пока нет целей</b><span>Поставьте цель — и отказы от покупок начнут к ней вести</span></span>
                <button className="btn ok" onClick={() => p.onCreateGoal(accountId)}>Создать</button>
              </div>
            )}
          </>
        )}

        {mode === 'expense' && <>
        <input className="field note-in" placeholder="Комментарий (необязательно)" value={note} maxLength={200}
          onChange={(e) => setNote(e.target.value)} enterKeyHint="done" />

        <div className="chips" role="group" aria-label="Категория — нажатие сохраняет трату">
          {shown.map((c) => {
            const isPred = !editing && pred.has(c.id);
            return (
              <button key={c.id} disabled={busy} aria-label={`${c.name}${isPred ? ', подсказка' : ''}`}
                className={`chip ${isPred ? 'pred' : ''} ${editing?.categoryId === c.id ? 'sel' : ''}`} onClick={() => save(c)}>
                <span className="ci" style={{ background: tint(c.color, 0.18), color: c.color }}><Icon name={c.icon} /></span>
                <span className="ell" style={{ maxWidth: 76 }}>{c.name}</span>
              </button>
            );
          })}
          <button className="chip more" aria-haspopup="dialog" aria-label="Все категории и новая категория" onClick={() => setPicker('cats')}>
            <span className="ci"><Icon name="grid" /></span>Ещё{cats.length > SHOWN_CHIPS ? ` · ${cats.length - SHOWN_CHIPS}` : ''}
          </button>
        </div>

        <div className="payer" role="group" aria-label="Кто платил">
          {account.type === 'shared' ? <>
            Платил(а):
            {account.members.map((m) => (
              <button key={m.id} className="avbtn" aria-pressed={paidBy === m.id} aria-label={m.id === me.id ? 'Вы' : m.firstName}
                onClick={() => setPaidBy(m.id)}>
                <Avatar name={m.id === me.id ? 'Вы' : m.firstName} color={m.color} />
              </button>
            ))}
            <span style={{ marginLeft: 'auto', fontSize: 12 }}>{visibleTo(account)}</span>
          </> : <><Icon name="lock" size={16} /> Личный счёт — эту трату видите только вы</>}
        </div>
        </>}

        <div className="pad" aria-label="Цифры">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9', '00', '0', '⌫'].map((k) => (
            <button key={k} className="num" onClick={() => press(k)} aria-label={k === '⌫' ? 'Стереть' : k}>
              {k === '⌫' ? <Icon name="back" /> : k}
            </button>
          ))}
        </div>
      </section>

      {picker === 'acct' && (
        <AccountPicker title="Куда записать трату" accounts={accounts} currentId={accountId}
          onPick={setAccountId} onNew={onNewAccount} onClose={() => setPicker(null)} />
      )}
      {picker === 'cats' && (
        <>
          <div className="scrim top" onClick={() => setPicker(null)} />
          <section ref={catsRef} className="sheet top" role="dialog" aria-modal="true" aria-label="Категории">
            <div className="grab" />
            <div className="pk-head">
              <h3>Категории · {account.name}</h3>
              <button className="iconbtn" aria-label="Закрыть" onClick={() => setPicker(null)}><Icon name="x" size={18} /></button>
            </div>
            <p className="note" style={{ margin: '0 2px 12px' }}>
              {amount ? `Нажмите категорию — трата ${num(amount)} ${sym} сохранится сразу.` : 'Выберите категорию, потом введите сумму.'}
            </p>
            <div className="chips">
              <button className="chip new" onClick={() => setPicker('newCat')}><span className="ci"><Icon name="plus" /></span>Новая</button>
              {cats.map((c) => (
                <button key={c.id} className="chip" disabled={busy} onClick={() => {
                  if (amount) void save(c);
                  else { setNewCatId(c.id); setPicker(null); setHint(`Категория: ${c.name} — введите сумму и нажмите её`); }
                }}>
                  <span className="ci" style={{ background: tint(c.color, 0.18), color: c.color }}><Icon name={c.icon} /></span>
                  <span className="ell" style={{ maxWidth: 76 }}>{c.name}</span>
                </button>
              ))}
            </div>
          </section>
        </>
      )}
      {picker === 'newCat' && (
        <CategoryEditor account={account} amount={amount || undefined} onClose={() => setPicker('cats')}
          onSaved={async (c) => {
            setPicker(null);
            setCats(await loadCats(accountId, true));
            setNewCatId(c.id);
            if (amount) await save(c);
            else setHint(`Категория «${c.name}» создана — введите сумму`);
          }} />
      )}
    </>
  );
}

/** Камера + BarcodeDetector (Chrome на Android). На iPhone кнопку не показываем — там нет BarcodeDetector. */
function QrScan({ onResult, onClose }: { onResult: (raw: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer = 0;
    let stopped = false;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (stopped || !video.current) return;
        video.current.srcObject = stream;
        await video.current.play();
        const detector = new (window as unknown as { BarcodeDetector: new (o: object) => { detect: (v: HTMLVideoElement) => Promise<{ rawValue: string }[]> } })
          .BarcodeDetector({ formats: ['qr_code'] });
        const scan = async () => {
          if (stopped || !video.current) return;
          const codes = await detector.detect(video.current).catch(() => []);
          if (codes[0]) onResult(codes[0].rawValue);
          else timer = window.setTimeout(scan, 300);
        };
        void scan();
      } catch {
        setError('Нет доступа к камере');
      }
    })();
    return () => { stopped = true; clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); };
  }, [onResult]);

  return (
    <div className="overlay-sim" onClick={onClose}>
      {error ? <b>{error}</b> : <video ref={video} className="qrvideo" playsInline muted />}
      <b style={{ fontSize: 18 }}>Наведите на QR‑код чека</b>
      <span className="muted" style={{ fontSize: 14 }}>Сумма и время заполнятся сами · нажмите, чтобы закрыть</span>
    </div>
  );
}
