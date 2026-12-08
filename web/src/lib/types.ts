import type { Capitalization } from './compound';

export type User = { id: string; firstName: string; lastName: string | null; username: string | null; color: string; phone: string | null };

export type Member = { id: string; firstName: string; color: string };

export type Account = {
  id: string;
  name: string;
  type: 'shared' | 'personal';
  icon: string;
  color: string;
  currency: string;
  budget: number;
  ownerId: string;
  isOwner: boolean;
  inviteUrl: string | null;
  members: Member[];
  spent: number;
};

export type Category = {
  id: string;
  slug: string | null;
  name: string;
  icon: string;
  color: string;
  keywords: string[];
  ownerId: string | null;
  accountId: string | null;
  /** Сколько подтверждённых трат в категории во всех моих счетах */
  usage?: number;
};

export type ExpenseSource = 'manual' | 'telegram' | 'applepay' | 'bank_push' | 'qr' | 'googlepay';

export type Expense = {
  id: string;
  accountId: string;
  categoryId: string;
  paidBy: string;
  createdBy: string;
  amount: number;
  note: string | null;
  source: ExpenseSource;
  status?: 'confirmed' | 'inbox';
  merchant?: string | null;
  card?: string | null;
  /** Как угадана категория автотраты: запомненный магазин, слова в названии или никак */
  guess?: 'rule' | 'keyword' | 'none' | null;
  duplicateOf?: string | null;
  spentAt: string;
  createdAt: string;
  /** Только на клиенте: ещё не отправлена на сервер */
  pending?: boolean;
};

/** Закрытый день: есть записанная трата (logged) или отметка «Ничего не покупал(а)» (free) */
export type DayState = 'logged' | 'free' | null;
export type Week = { today: string; days: { date: string; state: DayState }[]; closed: number; best: number };

/** Цель-копилка. Живёт в счёте, где её создали: общая видна и пополняется всеми участниками. Отдельно от бюджета. */
export type Goal = {
  id: string;
  accountId: string;
  accountName: string;
  accountType: 'shared' | 'personal';
  currency: string;
  name: string;
  icon: string;
  color: string;
  target: number;
  /** 'YYYY-MM-DD' или null — без срока */
  deadline: string | null;
  location: string | null;
  /** Депозит: % годовых; null — без процентов */
  rate: number | null;
  capitalization: Capitalization;
  /** true — проценты прибавляются к вкладу; false — выплачиваются */
  reinvest: boolean;
  taxPct: number;
  createdBy: string;
  achievedAt: string | null;
  createdAt: string;
  saved: number;
  skipsMonth: number;
  skipsMonthCount: number;
  /** Сколько откладывать в неделю до срока; null — без срока */
  weekly: number | null;
  /** Сколько откладывать в месяц до срока; null — без срока */
  monthly: number | null;
  /** Впереди (+) или позади (−) графика; null — без срока */
  ahead: number | null;
};

/** Запись цели: кто и сколько. Что именно не купили, не хранится. */
export type GoalEntry = { id: string; userId: string; kind: 'start' | 'deposit' | 'skip' | 'interest'; amount: number; createdAt: string };

export type SkipPreset = { categoryId: string; amount: number; name: string; icon: string; color: string };
export type GoalHints = { presets: SkipPreset[]; cushion: number | null };
