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
