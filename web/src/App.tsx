import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, setUnauthorizedHandler } from './lib/api';
import { money, monthRange } from './lib/format';
import { Icon } from './lib/icons';
import { dequeue, enqueue, flush, onQueueChange, pending, type NewExpense } from './lib/queue';
import { usePrefs } from './lib/prefs';
import { syncPush } from './lib/push';
import { guessCategory, parseQuickLine } from './lib/quick';
import { themeAccount, themeCategory, tt } from './lib/themed';
import { goalLeft, goalPct, isAchieved } from './lib/goals';
import type { Account, Category, Expense, Goal, User, Week } from './lib/types';
import { DepositCalc, type DepositSettings } from './screens/DepositCalc';
import { GoalDetail, type EntryResult } from './screens/GoalDetail';
import { GoalForm } from './screens/GoalForm';
import { Goals } from './screens/Goals';
import { Milestone } from './screens/Milestone';
import { Appearance } from './screens/Appearance';
import { AccountPicker } from './screens/AccountPicker';
import { Accounts, NewAccount } from './screens/Accounts';
import { AddSheet, visibleTo, type SheetResult } from './screens/AddSheet';
import { PaySetup } from './screens/PaySetup';
import { Categories } from './screens/Categories';
import { Home } from './screens/Home';
import { confirmAllToast, Inbox } from './screens/Inbox';
import { Join } from './screens/Join';
import { Login } from './screens/Login';
import { Reminders, type RemindersInfo } from './screens/Reminders';
import { CategoryReport } from './screens/CategoryReport';
import { Report } from './screens/Report';
import { Toast, type ToastData } from './screens/Toast';
import { WeekDigest } from './screens/WeekDigest';

export function App() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [joinCode, setJoinCode] = useState(() => location.pathname.match(/^\/join\/([\w-]+)/)?.[1] ?? null);

  useEffect(() => {
    setUnauthorizedHandler(() => setUser(null));
    api<{ user: User }>('/auth/me').then((r) => setUser(r.user)).catch(() => setUser((u) => (u === undefined ? null : u)));
  }, []);

  const onLogin = useCallback((u: User) => setUser(u), []);

  if (user === undefined) return null;
  if (user === null) return <Login onLogin={onLogin} note={joinCode ? 'Вас пригласили в общий счёт. Войдите, чтобы присоединиться.' : undefined} />;
  if (joinCode) {
    return <Join code={joinCode} onDone={(accountId) => {
      history.replaceState(null, '', '/');
      if (accountId) localStorage.setItem('account', accountId);
      setJoinCode(null);
    }} />;
  }
  return <Main me={user} onLogout={() => setUser(null)} />;
}

type View = 'home' | 'inbox' | 'stats' | 'catreport' | 'digest' | 'accounts' | 'cats' | 'reminders' | 'look' | 'goals' | 'goal' | 'goalform' | 'calc';
type GoalFormState = { editing?: Goal; template?: string; target?: number; accountId?: string; from: View };
const SUBVIEWS: View[] = ['cats', 'reminders', 'look'];

function Main({ me, onLogout }: { me: User; onLogout: () => void }) {
  // Push «Итоги недели» открывает /?digest=<счёт>: прошлая неделя этого счёта
  const digestParam = useRef(new URLSearchParams(location.search).get('digest'));
  // Понедельничный push «Отметить взнос» → /?goal=<id>&deposit=1; бот «Не купил — в цель» → /?skip=1
  const goalParam = useRef(new URLSearchParams(location.search).get('goal'));
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    if (digestParam.current || q.has('goal') || q.has('skip')) history.replaceState(null, '', '/');
  }, []);
  const [view, setViewState] = useState<View>(() =>
    digestParam.current ? 'digest' : goalParam.current ? 'goal' : new URLSearchParams(location.search).has('inbox') ? 'inbox' : 'home');
  const [goals, setGoals] = useState<Goal[] | null>(null);
  const [goal, setGoal] = useState<{ id: string; from: View; deposit?: boolean } | null>(() =>
    goalParam.current ? { id: goalParam.current, from: 'home', deposit: new URLSearchParams(location.search).has('deposit') } : null);
  const [goalForm, setGoalForm] = useState<GoalFormState | null>(null);
  // Калькулятор вклада: из цели (goal) или сам по себе; from — куда вернуться
  const [calc, setCalc] = useState<{ goal?: Goal; from: View } | null>(null);
  const [milestone, setMilestone] = useState<{ goal: Goal; value: number; toast?: ToastData } | null>(null);
  const closeMilestone = () => { if (milestone?.toast) setToast(milestone.toast); setMilestone(null); };
  const [digestOffset, setDigestOffset] = useState(digestParam.current && new URLSearchParams(location.search).get('w') !== '0' ? -1 : 0);
  const [backTo, setBackTo] = useState<View>('home');
  const [inbox, setInbox] = useState<Expense[]>([]);
  const [setupOpen, setSetupOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [newAccountOpen, setNewAccountOpen] = useState(false);
  const [month, setMonth] = useState(() => new Date());
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [accountId, setAccountIdState] = useState<string | null>(() => {
    if (digestParam.current) localStorage.setItem('account', digestParam.current);
    return localStorage.getItem('account');
  });
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [queue, setQueue] = useState(pending);
  const [cats, setCats] = useState<Record<string, Category[]>>({});
  const [reminders, setReminders] = useState<RemindersInfo | null>(null);
  const [sheet, setSheet] = useState<{ editing?: Expense; presetNote?: string; mode?: 'skip'; goalId?: string } | null>(() => {
    const q = new URLSearchParams(location.search);
    return q.has('skip') ? { mode: 'skip' } : q.has('add') ? {} : null;
  });
  const [toast, setToast] = useState<ToastData | null>(null);
  const [week, setWeek] = useState<Week | null>(null);
  const [weekBusy, setWeekBusy] = useState(false);
  // Отчёт → категория/участник: все траты с фильтрами; rev — перечитать после правки
  const [catReport, setCatReport] = useState<{ categoryId: string | null; who: string | null; from?: View }>({ categoryId: null, who: null });
  const [rev, setRev] = useState(0);
  const closeToast = useCallback(() => setToast(null), []);

  const prefs = usePrefs();
  const setView = (v: View) => { setBackTo(SUBVIEWS.includes(view) ? backTo : view); setViewState(v); window.scrollTo(0, 0); };
  const setAccountId = (id: string) => { localStorage.setItem('account', id); setAccountIdState(id); };
  const account = accounts?.find((a) => a.id === accountId) ?? accounts?.[0] ?? null;

  // Жест/кнопка «Назад» на Android: закрываем верхний слой (шторку, подэкран, раздел), а не выходим из приложения.
  // Пока есть что закрывать, в истории лежит одна запись-«заглушка»; назад снимает её, и мы закрываем слой.
  // Цели: список → цель → форма; назад возвращает туда, откуда пришли
  const openGoals = () => setView('goals');
  const openGoal = (id: string, opts: { deposit?: boolean } = {}) => {
    setGoal({ id, from: view === 'goalform' ? goalForm?.from ?? 'goals' : view, deposit: opts.deposit });
    setViewState('goal');
    window.scrollTo(0, 0);
  };
  const openGoalForm = (f: Omit<GoalFormState, 'from'>) => {
    setGoalForm({ ...f, from: view });
    setViewState('goalform');
    window.scrollTo(0, 0);
  };
  const closeGoalForm = () => { setViewState(goalForm?.from ?? 'goals'); setGoalForm(null); };
  const goalBack = () => setViewState(goal?.from && goal.from !== 'goal' ? goal.from : 'goals');
  const goalsBack = () => setViewState(backTo === 'goals' || backTo === 'goal' || backTo === 'goalform' ? 'home' : backTo);

  const goBack = (): boolean => {
    if (milestone) closeMilestone();
    else if (sheet) setSheet(null);
    else if (view === 'calc') setViewState(calc?.from ?? 'goals');
    else if (view === 'goalform') closeGoalForm();
    else if (view === 'goal') goalBack();
    else if (view === 'goals') goalsBack();
    else if (setupOpen) { setSetupOpen(false); refresh(); }
    else if (newAccountOpen) setNewAccountOpen(false);
    else if (pickerOpen) setPickerOpen(false);
    else if (view === 'cats' || view === 'look') setViewState('accounts');
    else if (view === 'reminders') setViewState(backTo);
    else if (view === 'catreport') setViewState(catReport.from ?? 'stats');
    else if (view === 'digest') setViewState('stats');
    else if (view !== 'home') setViewState('home');
    else return false;
    return true;
  };
  const canGoBack = !!(milestone || sheet || setupOpen || newAccountOpen || pickerOpen) || view !== 'home';
  const goBackRef = useRef(goBack);
  goBackRef.current = goBack;
  const guard = useRef({ pushed: false, skip: false });

  useEffect(() => {
    const onPop = () => {
      const g = guard.current;
      if (g.skip) { g.skip = false; return; }
      g.pushed = false;
      goBackRef.current();
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    const g = guard.current;
    if (canGoBack && !g.pushed) {
      history.pushState({ guard: true }, '');
      g.pushed = true;
    } else if (!canGoBack && g.pushed) {
      // закрыли кнопкой в интерфейсе — убираем лишнюю запись, иначе следующий «назад» ничего не сделает
      g.pushed = false;
      g.skip = true;
      history.back();
    }
  }, [canGoBack, view, sheet, setupOpen, newAccountOpen, pickerOpen, milestone]);

  const loadCats = useCallback(async (id: string, force = false) => {
    if (!force && cats[id]) return cats[id];
    const r = await api<{ categories: Category[] }>('/categories', { query: { accountId: id } });
    // тема меняет подписи и цвета категорий только на экране (lib/themed.ts)
    const list = r.categories.map(themeCategory);
    setCats((c) => ({ ...c, [id]: list }));
    return list;
  }, [cats]);

  const loadSeq = useRef(0);
  const reload = useCallback(async () => {
    const seq = ++loadSeq.current;
    const range = monthRange(month);
    const r = await api<{ accounts: Account[] }>('/accounts', { query: range });
    if (seq !== loadSeq.current) return;
    setAccounts(r.accounts.map(themeAccount));
    const current = r.accounts.find((a) => a.id === accountId) ?? r.accounts[0];
    if (!current) return;
    const [ex, cs, ib, wk, gs] = await Promise.all([
      api<{ expenses: Expense[] }>('/expenses', { query: { accountId: current.id, ...range } }),
      api<{ categories: Category[] }>('/categories', { query: { accountId: current.id } }),
      api<{ items: Expense[] }>('/inbox'),
      // неделя «X из 7» и цели не должны ломать загрузку главной
      api<Week>('/days', { query: { tz: Intl.DateTimeFormat().resolvedOptions().timeZone } }).catch(() => null),
      api<{ goals: Goal[] }>('/goals').catch(() => null),
    ]);
    if (seq !== loadSeq.current) return;
    setExpenses(ex.expenses);
    if (wk) setWeek(wk);
    if (gs) setGoals(gs.goals);
    setInbox(ib.items);
    setCats((c) => ({ ...c, [current.id]: cs.categories.map(themeCategory) }));
  }, [month, accountId]);
  const refresh = () => void reload().catch(() => {});

  useEffect(() => { refresh(); }, [reload]); // eslint-disable-line react-hooks/exhaustive-deps

  // Сменили стиль: категории и счета перечитываем, чтобы подписи и цвета взяли новую тему
  const themeRef = useRef(prefs.theme);
  useEffect(() => {
    if (themeRef.current === prefs.theme) return;
    themeRef.current = prefs.theme;
    setCats({});
    refresh();
  }, [prefs.theme]); // eslint-disable-line react-hooks/exhaustive-deps

  // Устройство уже подписано на push — напоминаем серверу, чей это телефон
  useEffect(() => { void syncPush().catch(() => {}); }, [me.id]);

  useEffect(() => {
    if (reminders || (view !== 'reminders' && view !== 'accounts')) return;
    void api<RemindersInfo>('/settings/reminders').then(setReminders).catch(() => {});
  }, [view, reminders]);

  // Пока нет живой синхронизации, обновляем при возврате в приложение
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      void flush().then(reload).catch(() => {});
    };
    document.addEventListener('visibilitychange', onVisible);
    const off = onQueueChange(() => setQueue(pending()));
    void flush().then(() => setQueue(pending()));
    return () => { document.removeEventListener('visibilitychange', onVisible); off(); };
  }, [reload]);

  // Траты из офлайн-очереди показываем сразу, с пометкой «не отправлено»
  const shown = useMemo(() => {
    if (!account) return [];
    const { from, to } = monthRange(month);
    const local: Expense[] = queue
      .filter((q: NewExpense) => q.accountId === account.id && q.spentAt >= from && q.spentAt < to && !expenses.some((e) => e.id === q.id))
      .map((q) => ({ ...q, createdBy: me.id, source: q.source ?? 'manual', createdAt: q.spentAt, pending: true }));
    return [...local, ...expenses].sort((a, b) => b.spentAt.localeCompare(a.spentAt));
  }, [account, expenses, queue, month, me.id]);

  // Веха закрывает экран: тост с «Отменить» показываем после неё, иначе он успеет исчезнуть под вехой
  const showAfterMilestone = (t: ToastData, m?: { goal: Goal; value: number }) => {
    if (m) { setToast(null); setMilestone({ ...m, toast: t }); } else setToast(t);
  };

  const onSheetDone = (res: SheetResult) => {
    setSheet(null);
    showAfterMilestone(res.toast, res.milestone);
    setRev((r) => r + 1);
    refresh();
  };

  // Взнос из экрана цели: веха — экраном вехи, затем тост с «Отменить»
  const onGoalEntry = (r: EntryResult, entryId: string, kind: 'deposit' | 'interest' = 'deposit') => {
    showAfterMilestone({
      text: kind === 'interest' ? `Проценты по «${r.goal.name}» отмечены` : `Взнос в «${r.goal.name}» отмечен`,
      sub: `Теперь ${Math.floor(goalPct(r.goal))}% · ещё ${money(goalLeft(r.goal), r.goal.currency)}`,
      undo: async () => {
        await api(`/goals/${r.goal.id}/entries/${entryId}`, { method: 'DELETE' }).catch(() => {});
        setToast({ text: kind === 'interest' ? 'Проценты отменены' : 'Взнос отменён' });
        setRev((x) => x + 1);
        refresh();
      },
    }, r.milestone ? { goal: r.goal, value: r.milestone } : undefined);
    refresh();
  };

  const confirmAll = async () => {
    try {
      setToast(confirmAllToast(await api<{ confirmed: number; skipped: number }>('/inbox/confirm-all', { method: 'POST' })));
    } catch (e) {
      setToast({ text: 'Не получилось', sub: (e as Error).message, error: true });
    }
    refresh();
  };

  // «Ничего не покупал(а)»: день закрыт без трат, напоминаний сегодня больше не будет
  const noSpend = async () => {
    setWeekBusy(true);
    try {
      const w = await api<Week>('/days/no-spend', { method: 'POST' });
      setWeek(w);
      setToast({
        text: 'День закрыт без трат',
        sub: `${w.closed} из 7 на этой неделе`,
        undo: async () => setWeek(await api<Week>('/days/no-spend', { method: 'DELETE' })),
      });
    } catch (e) {
      setToast({ text: 'Не получилось закрыть день', sub: (e as Error).message, error: true });
    } finally {
      setWeekBusy(false);
    }
  };

  // Быстрая строка на главной: «кофе 1200» → категория по словам, иначе «Другое»
  const quickAdd = async (text: string): Promise<string | null> => {
    if (!account) return null;
    const parsed = parseQuickLine(text);
    if (!parsed) return 'Не нашёл сумму. Пример: «кофе 1200»';
    const list = await loadCats(account.id);
    const cat = guessCategory(parsed.text, list) ?? list.find((c) => c.slug === 'other') ?? list[0];
    if (!cat) return 'Нет категорий';
    const item = {
      id: crypto.randomUUID(), accountId: account.id, categoryId: cat.id, amount: parsed.amount,
      note: parsed.text || null, paidBy: me.id, spentAt: new Date().toISOString(),
    };
    const online = await enqueue(item);
    setToast({
      text: `${cat.name} · ${money(parsed.amount, account.currency)}${online ? '' : ' — сохранено на телефоне'}`,
      sub: online ? `→ ${account.name} · ${visibleTo(account)}` : 'отправим, когда появится сеть',
      undo: async () => {
        dequeue(item.id);
        if (online) await api(`/expenses/${item.id}`, { method: 'DELETE' }).catch(() => {});
        setToast({ text: 'Трата отменена' });
        refresh();
      },
    });
    refresh();
    return null;
  };

  if (!accounts) return null;

  const navBtn = (id: View, label: string, icon: string, also: View[] = []) => (
    <button aria-current={view === id || also.includes(view) ? 'page' : undefined} onClick={() => setView(id)}>
      <Icon name={icon} /> {label}
      {id === 'inbox' && inbox.length > 0 && <span className="badge num" aria-label={`${inbox.length} новых`}>{inbox.length}</span>}
    </button>
  );

  return (
    <div className="app">
      {view === 'home' && account && (
        <Home
          me={me}
          account={account}
          accountsCount={accounts.length}
          month={month}
          setMonth={setMonth}
          expenses={shown}
          categories={cats[account.id] ?? []}
          inboxCount={inbox.length}
          onOpenPicker={() => setPickerOpen(true)}
          onOpenReminders={() => setView('reminders')}
          onOpenInbox={() => setView('inbox')}
          onConfirmAll={confirmAll}
          onEdit={(e) => !e.pending && setSheet({ editing: e })}
          onQuickAdd={quickAdd}
          chocolate={prefs.chocolate}
          onBuyChocolate={(half) => setSheet({ presetNote: half ? 'половинка шоколадки' : 'шоколадка' })}
          week={week}
          weekBusy={weekBusy}
          onNoSpend={noSpend}
          onAdd={() => setSheet({})}
          goals={goals ?? []}
          goalsLoaded={goals !== null}
          onOpenGoal={(id) => openGoal(id)}
          onOpenGoals={openGoals}
        />
      )}
      {view === 'goals' && account && (
        <Goals me={me} accounts={accounts} currentAccount={account} goals={goals} onBack={goalsBack}
          onOpen={(id) => openGoal(id)} onNew={(template, target) => openGoalForm({ template, target })}
          onOpenCalc={() => { setCalc({ from: 'goals' }); setViewState('calc'); window.scrollTo(0, 0); }} />
      )}
      {view === 'calc' && calc && account && (
        <DepositCalc key={calc.goal?.id ?? 'free'} goal={calc.goal} currency={calc.goal?.currency ?? account.currency}
          onBack={() => setViewState(calc.from)}
          onApply={calc.goal ? async (st: DepositSettings) => {
            try {
              await api(`/goals/${calc.goal!.id}`, { method: 'PATCH', body: st });
              setToast({ text: st.rate ? 'Ставка сохранена в цель' : 'Депозит у цели выключен', sub: 'Темп пересчитан с процентами' });
              setRev((r) => r + 1);
              refresh();
              setViewState('goal');
            } catch (e) {
              setToast({ text: 'Не сохранилось', sub: (e as Error).message, error: true });
            }
          } : undefined} />
      )}
      {view === 'goal' && goal && (
        <GoalDetail key={goal.id} me={me} accounts={accounts} goalId={goal.id} depositOpen={goal.deposit} rev={rev}
          onBack={goalBack}
          onEdit={(g) => openGoalForm({ editing: g })}
          onSkip={(g) => setSheet({ mode: 'skip', goalId: g.id })}
          onEntry={onGoalEntry}
          onOpenCalc={(g) => { setCalc({ goal: g, from: 'goal' }); setViewState('calc'); window.scrollTo(0, 0); }}
          onToast={setToast} />
      )}
      {view === 'goalform' && goalForm && account && (
        <GoalForm accounts={accounts} currentAccountId={goalForm.accountId ?? account.id} editing={goalForm.editing}
          template={goalForm.template} presetTarget={goalForm.target}
          onClose={closeGoalForm}
          onSaved={(g, created) => {
            setToast({ text: created ? `Цель «${g.name}» создана` : 'Цель сохранена', sub: g.accountType === 'shared' ? `Видят и пополняют все участники «${g.accountName}»` : 'Видите только вы' });
            setGoalForm(null);
            setGoal({ id: g.id, from: created ? 'goals' : goal?.from ?? 'goals' });
            setViewState('goal');
            setRev((r) => r + 1);
            refresh();
          }}
          onDeleted={(g) => {
            setToast({ text: `Цель «${g.name}» удалена` });
            setGoalForm(null);
            setViewState('goals');
            refresh();
          }} />
      )}
      {view === 'inbox' && (
        <Inbox
          items={inbox}
          accounts={accounts}
          loadCats={loadCats}
          onChanged={(t) => { if (t) setToast(t); refresh(); }}
          onConfirmAll={confirmAll}
          onSetup={() => setSetupOpen(true)}
        />
      )}
      {view === 'stats' && account && (
        <Report account={account} accounts={accounts} month={month} expenses={expenses} categories={cats[account.id] ?? []} onPickAccount={setAccountId}
          onOpen={(categoryId, who) => { setCatReport({ categoryId, who }); setViewState('catreport'); window.scrollTo(0, 0); }}
          onOpenWeek={() => { setDigestOffset(0); setViewState('digest'); window.scrollTo(0, 0); }} />
      )}
      {view === 'digest' && account && (
        <WeekDigest key={`${account.id}:${digestOffset}`} me={me} account={account} categories={cats[account.id] ?? []}
          initialOffset={digestOffset} inboxCount={inbox.length}
          onBack={() => setViewState('stats')}
          onOpenCategory={(id) => { setCatReport({ categoryId: id, who: null, from: 'digest' }); setViewState('catreport'); window.scrollTo(0, 0); }}
          onOpenInbox={() => setView('inbox')} />
      )}
      {view === 'catreport' && account && (
        <CategoryReport key={`${account.id}:${catReport.categoryId}:${catReport.who}`} me={me} account={account} month={month}
          categories={cats[account.id] ?? []} categoryId={catReport.categoryId} initialWho={catReport.who} rev={rev}
          onBack={() => setViewState(catReport.from ?? 'stats')} onEdit={(e) => setSheet({ editing: e })} />
      )}
      {view === 'accounts' && (
        <Accounts
          me={me}
          accounts={accounts}
          currentId={account?.id ?? null}
          categories={account ? cats[account.id] ?? [] : []}
          reminderMode={reminders?.settings.mode ?? null}
          onPick={(id) => { setAccountId(id); setView('home'); }}
          onNewAccount={() => setNewAccountOpen(true)}
          onOpenCategories={() => setView('cats')}
          onOpenReminders={() => setView('reminders')}
          onOpenLook={() => setView('look')}
          onSetupApplePay={() => setSetupOpen(true)}
          goalsCount={goals ? goals.filter((g) => !isAchieved(g)).length : null}
          onOpenGoals={openGoals}
          onLogout={async () => { await api('/auth/logout', { method: 'POST' }).catch(() => {}); onLogout(); }}
        />
      )}
      {view === 'cats' && account && (
        <Categories account={account} accounts={accounts} loadCats={loadCats} onBack={() => setViewState('accounts')} onToast={setToast} />
      )}
      {view === 'look' && <Appearance onBack={() => setViewState('accounts')} />}
      {view === 'reminders' && (
        <Reminders info={reminders} onBack={() => setViewState(backTo)} onSaved={setReminders} />
      )}

      <nav className={`nav ${sheet ? 'hide' : ''}`} aria-label="Разделы">
        <div className="nav-in">
          {navBtn('home', tt('home'), 'home', ['reminders'])}
          {navBtn('inbox', tt('inbox'), 'inbox')}
          <button className="fab" aria-label="Добавить трату" onClick={() => setSheet({})}>
            <Icon name="plus" size={30} />
          </button>
          {navBtn('stats', tt('stats'), 'chart', ['catreport', 'digest'])}
          {navBtn('accounts', tt('accounts'), 'wallet', ['cats', 'look', 'goals', 'goal', 'goalform', 'calc'])}
        </div>
      </nav>

      {sheet && account && (
        <AddSheet
          me={me}
          accounts={accounts}
          initialAccountId={sheet.editing?.accountId ?? account.id}
          editing={sheet.editing}
          presetNote={sheet.presetNote}
          recent={expenses}
          loadCats={loadCats}
          onClose={() => setSheet(null)}
          onDone={onSheetDone}
          onNewAccount={() => setNewAccountOpen(true)}
          mode={sheet.mode}
          goals={goals ?? []}
          presetGoalId={sheet.goalId}
          onCreateGoal={(accountId) => { setSheet(null); openGoalForm({ accountId }); }}
        />
      )}
      {milestone && <Milestone goal={milestone.goal} value={milestone.value} onClose={closeMilestone} />}
      {pickerOpen && account && (
        <AccountPicker title="Счета" accounts={accounts} currentId={account.id} onPick={setAccountId}
          onNew={() => { setPickerOpen(false); setNewAccountOpen(true); }} onClose={() => setPickerOpen(false)} />
      )}
      {newAccountOpen && (
        <NewAccount onClose={() => setNewAccountOpen(false)} onCreated={(a) => {
          setNewAccountOpen(false);
          setAccountId(a.id);
          setToast({ text: `Счёт «${a.name}» создан`, sub: a.type === 'shared' ? 'Отправьте ссылку-приглашение семье' : 'Видите только вы' });
        }} />
      )}
      {setupOpen && (
        <PaySetup accounts={accounts} onClose={() => { setSetupOpen(false); refresh(); }} onTestSent={refresh} />
      )}
      {toast && <Toast data={toast} onClose={closeToast} />}
    </div>
  );
}
