import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Plus } from 'lucide-react';
import {
  useBulkUpdateTransactions,
  useCategoryList,
  useRestoreTransactions,
  type Transaction,
  type TxSnapshot,
} from '../../api/hooks';
import { apiFetch, apiPost } from '../../api/client';
import { useToast } from '../layout/Toast';

/**
 * Kategorie-Chip einer Buchung. Klick öffnet eine Schnellauswahl, die sofort speichert;
 * der Toast bietet danach „Rückgängig“, „auch die anderen Buchungen dieses Empfängers“ und „Regel anlegen“.
 */
export function CategoryTag({ transaction }: { transaction: Transaction }) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const category = transaction.category || 'Sonstiges';

  return (
    <>
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); setAnchor(e.currentTarget.getBoundingClientRect()); }}
        title="Kategorie ändern"
        className="inline-block px-2.5 py-1 bg-surface-2 rounded-lg text-[11px] text-text-2 font-medium cursor-pointer hover:bg-accent/8 hover:text-accent transition-colors text-left"
      >
        {category}
      </button>
      {anchor && <CategoryPicker transaction={transaction} anchor={anchor} onClose={() => setAnchor(null)} />}
    </>
  );
}

function CategoryPicker({ transaction, anchor, onClose }: { transaction: Transaction; anchor: DOMRect; onClose: () => void }) {
  const { data: categories = [] } = useCategoryList();
  const bulk = useBulkUpdateTransactions();
  const restore = useRestoreTransactions();
  const qc = useQueryClient();
  const { toast } = useToast();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: anchor.bottom + 4, left: anchor.left });

  const current = transaction.category || 'Sonstiges';
  const options = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q ? categories.filter((c) => c.toLowerCase().includes(q)) : categories;
    return list;
  }, [categories, query]);
  const canCreate = query.trim() !== '' && !categories.some((c) => c.toLowerCase() === query.trim().toLowerCase());
  const total = options.length + (canCreate ? 1 : 0);

  // Innerhalb des Fensters halten (unten zu wenig Platz → nach oben aufklappen)
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const h = el.offsetHeight, w = el.offsetWidth;
    const top = anchor.bottom + 4 + h > window.innerHeight - 8 ? Math.max(8, anchor.top - 4 - h) : anchor.bottom + 4;
    const left = Math.min(Math.max(8, anchor.left), window.innerWidth - w - 8);
    setPos({ top, left });
  }, [anchor]);

  const coarse = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
  // Esc schließt nur die Auswahl (nicht das Seitenpanel dahinter), Klick außerhalb schließt
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); onClose(); }
    };
    const onDown = (e: MouseEvent) => { if (!boxRef.current?.contains(e.target as Node)) onClose(); };
    // Auf Touch-Geräten verschiebt die Bildschirmtastatur die Seite: Dort schließt nur das Tippen daneben
    const onScroll = (e: Event) => { if (!coarse && !boxRef.current?.contains(e.target as Node)) onClose(); };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [onClose, coarse]);

  useEffect(() => { setActive(0); }, [query]);

  // Hinweis: Die Auswahl ist beim Klick auf eine Toast-Aktion schon geschlossen (unmounted). mutate()-Callbacks
  // würden dann nicht mehr feuern, daher durchgehend mutateAsync.
  const undo = (previous: TxSnapshot[]) =>
    restore.mutateAsync(previous)
      .then(() => toast('Rückgängig gemacht'))
      .catch((err: Error) => toast('Fehler: ' + err.message, 'error'));

  const pick = async (category: string) => {
    onClose();
    if (category === current && transaction.category_locked) return;
    try {
      const res = await bulk.mutateAsync({ ids: [transaction.id], category });
      const cp = transaction.counterparty?.trim();
      let others = 0;
      // Umbuchungen gehören zu keiner Kategorie: nicht mitzählen und nicht mitändern
      const otherFilter = cp ? { counterparty: cp, locked: '0', not_category: category, transfer: 'exclude' } : null;
      if (otherFilter) {
        const page = await apiFetch<{ total: number }>(`/transactions/page?${new URLSearchParams({ ...otherFilter, limit: '1' })}`);
        others = page.total;
      }
      const actions = [{ label: 'Rückgängig', onClick: () => undo(res.previous) }];
      if (otherFilter && others > 0) {
        actions.push({
          label: `Auch ${others} weitere`,
          onClick: () => bulk.mutateAsync({ filter: otherFilter, category })
            .then((r) => toast(`${r.updated} weitere Buchungen von ${cp} → ${category}`, 'success', {
              actions: [{ label: 'Rückgängig', onClick: () => undo(r.previous) }],
            }))
            .catch((err: Error) => toast('Fehler: ' + err.message, 'error')),
        });
      }
      if (cp) {
        actions.push({
          label: '+ Regel',
          onClick: async () => {
            try {
              await apiPost('/category-rules', { category, pattern: cp, match_field: 'counterparty', match_type: 'keyword', priority: 50 });
              qc.invalidateQueries({ queryKey: ['categoryRules'] });
              const r = otherFilter ? await bulk.mutateAsync({ filter: otherFilter, category }).catch(() => null) : null;
              toast(`Regel angelegt: „${cp}“ → ${category}${r?.updated ? ` · ${r.updated} weitere Buchungen geändert` : ''}`, 'success',
                r?.updated ? { actions: [{ label: 'Buchungen zurücksetzen', onClick: () => undo(r.previous) }] } : {});
            } catch (err: any) {
              toast('Fehler: ' + err.message, 'error');
            }
          },
        });
      }
      toast(`→ ${category}${others > 0 ? ` · ${others} weitere von ${cp} offen` : ''}`, 'success', { actions });
    } catch (err: any) {
      toast('Fehler: ' + err.message, 'error');
    }
  };

  const choose = (i: number) => {
    if (i < options.length) pick(options[i]);
    else if (canCreate) pick(query.trim());
  };

  return createPortal(
    <div
      ref={boxRef}
      onClick={(e) => e.stopPropagation()}
      style={{ top: pos.top, left: pos.left }}
      className="fixed z-90 w-64 bg-surface border border-border rounded-xl shadow-card-hover overflow-hidden"
      role="dialog"
      aria-label="Kategorie wählen"
    >
      <div className="p-2 border-b border-border">
        <input
          autoFocus={!coarse}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(total - 1, a + 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
            else if (e.key === 'Enter') { e.preventDefault(); choose(active); }
          }}
          placeholder="Kategorie suchen oder neu…"
          className="w-full px-2.5 py-1.5 text-[13px] bg-surface-2 rounded-lg outline-hidden focus:ring-2 focus:ring-accent/30"
        />
      </div>
      <ul className="max-h-64 overflow-y-auto py-1" role="listbox">
        {options.map((c, i) => (
          <li key={c}>
            <button
              type="button"
              role="option"
              aria-selected={i === active}
              onMouseEnter={() => setActive(i)}
              onClick={() => choose(i)}
              className={`w-full flex items-center gap-2 px-3 py-1.5 text-[13px] text-left ${i === active ? 'bg-accent/8 text-accent' : 'text-text'}`}
            >
              <span className="flex-1 truncate">{c}</span>
              {c === current && <Check size={13} className="text-accent shrink-0" />}
            </button>
          </li>
        ))}
        {canCreate && (
          <li>
            <button
              type="button"
              onMouseEnter={() => setActive(options.length)}
              onClick={() => choose(options.length)}
              className={`w-full flex items-center gap-2 px-3 py-1.5 text-[13px] text-left ${active === options.length ? 'bg-accent/8 text-accent' : 'text-text-2'}`}
            >
              <Plus size={13} /> „{query.trim()}“ anlegen
            </button>
          </li>
        )}
        {total === 0 && <li className="px-3 py-2 text-[12px] text-text-3">Keine Kategorie gefunden</li>}
      </ul>
    </div>,
    document.body,
  );
}
