import { useEffect, useState } from 'react';
import { useSheetDrag } from '../lib/sheetDrag';
import { api } from '../lib/api';
import { money, plural, tint } from '../lib/format';
import { CAT_ICONS, COLORS, Icon } from '../lib/icons';
import type { Account, Category } from '../lib/types';
import type { ToastData } from './Toast';

/**
 * Создание и правка категории. Используется и на экране «Категории», и в шторке ввода
 * («Создать и добавить 7 000 ₸» — категория создаётся, и трата сразу сохраняется в неё).
 */
export function CategoryEditor({ account, initial, amount, onClose, onSaved }: {
  account: Account;
  initial?: Category;
  /** Если задано — кнопка «Создать и добавить N ₸» */
  amount?: number;
  onClose: () => void;
  onSaved: (c: Category) => void;
}) {
  const sheetRef = useSheetDrag(onClose);
  const [name, setName] = useState(initial?.name ?? '');
  const [icon, setIcon] = useState(initial?.icon ?? 'tag');
  const [color, setColor] = useState(initial?.color ?? COLORS[7]!);
  const [onlyHere, setOnlyHere] = useState(initial ? !!initial.accountId : account.type === 'shared');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) { setError('Введите название'); return; }
    setBusy(true);
    try {
      const { category } = initial
        ? await api<{ category: Category }>(`/categories/${initial.id}`, { method: 'PATCH', body: { name: name.trim(), icon, color } })
        : await api<{ category: Category }>('/categories', { body: { name: name.trim(), icon, color, accountId: onlyHere ? account.id : null } });
      onSaved(category);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <>
      <div className="scrim top" onClick={onClose} />
      <section ref={sheetRef} className="sheet top" role="dialog" aria-modal="true" aria-label={initial ? 'Изменить категорию' : 'Новая категория'}>
        <div className="grab" />
        <div className="pk-head">
          <h3>{initial ? 'Изменить категорию' : 'Новая категория'}</h3>
          <button className="iconbtn" aria-label="Закрыть" onClick={onClose}><Icon name="x" size={18} /></button>
        </div>
        <div className="preview">
          <span className="aico" style={{ background: tint(color, 0.2), color }}><Icon name={icon} /></span>
          <span><b>{name.trim() || 'Название'}</b><span>{onlyHere ? `Только в «${account.name}»` : 'Во всех ваших счетах'}</span></span>
        </div>
        <form className="form" onSubmit={submit} noValidate>
          <label><span>Название</span>
            <input className="field" autoFocus value={name} maxLength={24} placeholder="Например: Кот, Ремонт, Подарки" enterKeyHint="done"
              aria-invalid={!!error} onChange={(e) => { setName(e.target.value); setError(null); }} />
          </label>
          {error && <p className="ferr" role="alert"><Icon name="alert" size={16} /> {error}</p>}
          <div><span className="lb">Иконка</span>
            <div className="icgrid" role="group" aria-label="Иконка">
              {CAT_ICONS.map((i) => (
                <button type="button" key={i} aria-pressed={icon === i} aria-label={`Иконка ${i}`} onClick={() => setIcon(i)} style={{ color: icon === i ? color : undefined }}>
                  <Icon name={i} size={20} />
                </button>
              ))}
            </div>
          </div>
          <div><span className="lb">Цвет</span>
            <div className="swatches" role="group" aria-label="Цвет">
              {COLORS.map((c) => <button type="button" key={c} aria-pressed={color === c} aria-label={`Цвет ${c}`} onClick={() => setColor(c)} style={{ background: c }} />)}
            </div>
          </div>
          {!initial && (
            <div><span className="lb">Где показывать</span>
              <div className="seg">
                <button type="button" aria-pressed={!onlyHere} onClick={() => setOnlyHere(false)}>Во всех счетах</button>
                <button type="button" aria-pressed={onlyHere} onClick={() => setOnlyHere(true)} className="ell">Только «{account.name}»</button>
              </div>
            </div>
          )}
          <button className="btn pri lg full" disabled={busy}>
            <Icon name="check" size={18} />
            {initial ? 'Сохранить' : amount ? `Создать и добавить ${money(amount, account.currency)}` : 'Создать категорию'}
          </button>
        </form>
      </section>
    </>
  );
}

export function Categories({ account, accounts, loadCats, onBack, onToast }: {
  account: Account;
  accounts: Account[];
  loadCats: (accountId: string, force?: boolean) => Promise<Category[]>;
  onBack: () => void;
  onToast: (t: ToastData) => void;
}) {
  const [cats, setCats] = useState<Category[] | null>(null);
  const [editor, setEditor] = useState<{ initial?: Category } | null>(null);
  const [confirmDel, setConfirmDel] = useState<string | null>(null);

  const reload = async () => setCats(await loadCats(account.id, true));
  useEffect(() => { void reload(); }, [account.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const own = cats?.filter((c) => c.ownerId) ?? [];
  const std = cats?.filter((c) => !c.ownerId) ?? [];
  const accName = (id: string | null) => accounts.find((a) => a.id === id)?.name ?? '';

  const remove = async (c: Category) => {
    const r = await api<{ movedExpenses: number }>(`/categories/${c.id}`, { method: 'DELETE' });
    setConfirmDel(null);
    onToast({
      text: `«${c.name}» удалена`,
      sub: r.movedExpenses ? `${r.movedExpenses} ${plural(r.movedExpenses, 'трата перенесена', 'траты перенесены', 'трат перенесено')} в «Другое»` : undefined,
    });
    void reload();
  };

  const row = (c: Category) => (
    <div key={c.id} className="crow">
      <span className="aico" style={{ background: tint(c.color, 0.18), color: c.color }}><Icon name={c.icon} size={18} /></span>
      <span className="t">
        <b>{c.name}</b>
        <span>{c.accountId ? `Только в «${accName(c.accountId)}»` : 'Во всех счетах'} · {c.usage ?? 0} {plural(c.usage ?? 0, 'трата', 'траты', 'трат')}</span>
      </span>
      {c.ownerId && (confirmDel === c.id ? (
        <span style={{ display: 'flex', gap: 6 }}>
          <button className="btn ghost" style={{ minHeight: 36, padding: '0 10px' }} onClick={() => setConfirmDel(null)}>Нет</button>
          <button className="btn danger" style={{ minHeight: 36, padding: '0 10px' }} onClick={() => remove(c)}>Удалить</button>
        </span>
      ) : (
        <>
          <button className="iconbtn bare" aria-label={`Изменить «${c.name}»`} onClick={() => setEditor({ initial: c })}><Icon name="edit" size={18} /></button>
          <button className="iconbtn bare danger-ic" aria-label={`Удалить «${c.name}»`} onClick={() => setConfirmDel(c.id)}><Icon name="trash" size={18} /></button>
        </>
      ))}
    </div>
  );

  return (
    <main className="view">
      <button className="back" onClick={onBack}><Icon name="chevL" size={18} /> Счета</button>
      <header className="topbar" style={{ marginTop: 0 }}>
        <h2>Категории</h2>
        <button className="btn pri" onClick={() => setEditor({})}><Icon name="plus" size={18} /> Новая</button>
      </header>
      <p className="note">
        Свою категорию можно сделать для всех счетов или только для одного — например «Кот Барсик» только в «Семья». Её сразу видят все участники счёта.
        При удалении траты переносятся в «Другое». Сейчас показаны категории для «{account.name}».
      </p>
      <div className="sec"><h3>Свои</h3><span>{own.length}</span></div>
      <div className="list">
        {own.length ? own.map(row) : (
          <div className="crow"><span className="t"><span>Пока нет. Создайте здесь или прямо при вводе траты — «Ещё» → «Новая».</span></span></div>
        )}
      </div>
      <div className="sec"><h3>Стандартные</h3><span>{std.length}</span></div>
      <div className="list">{std.map(row)}</div>

      {editor && (
        <CategoryEditor account={account} initial={editor.initial} onClose={() => setEditor(null)}
          onSaved={(c) => { setEditor(null); onToast({ text: editor.initial ? 'Сохранено' : `Категория «${c.name}» создана` }); void reload(); }} />
      )}
    </main>
  );
}
