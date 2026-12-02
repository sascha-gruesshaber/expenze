import { createFileRoute } from '@tanstack/react-router';
import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { Loader2, ArrowLeftRight, X } from 'lucide-react';
import { useTransactionPage, useCategoryList, useBulkUpdateTransactions, transactionQueryString, type Transaction } from '../api/hooks';
import { FilterBar, TX_FILTER_DEFAULTS, type TxFilterState } from '../components/transactions/FilterBar';
import { TransactionTable } from '../components/transactions/TransactionTable';
import { TransactionDrawer } from '../components/transactions/TransactionDrawer';
import { useFilters } from '../lib/filterContext';
import { useUrlState } from '../lib/urlState';
import { formatEUR } from '../lib/format';
import { useToast } from '../components/layout/Toast';

export const Route = createFileRoute('/transactions')({
  component: TransactionsPage,
});

function TransactionsPage() {
  const { filters: globalFilters } = useFilters();
  const [f, setF] = useUrlState<TxFilterState>(TX_FILTER_DEFAULTS);
  const query = { ...globalFilters, ...f };
  const { data, fetchNextPage, hasNextPage, isFetchingNextPage, isLoading } = useTransactionPage(query);
  const { data: categoryList = [] } = useCategoryList();
  const bulk = useBulkUpdateTransactions();
  const { toast } = useToast();

  const items = useMemo(() => data?.pages.flatMap(p => p.items) ?? [], [data]);
  const head = data?.pages[0];
  const qs = transactionQueryString(query);

  // Auswahl (mit Shift-Klick für Bereiche); bei Filterwechsel zurücksetzen
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const lastClicked = useRef<number | null>(null);
  useEffect(() => { setSelected(new Set()); }, [qs]);

  const toggle = useCallback((id: number, shift: boolean) => {
    setSelected(prev => {
      const next = new Set(prev);
      if (shift && lastClicked.current !== null) {
        const a = items.findIndex(t => t.id === lastClicked.current);
        const b = items.findIndex(t => t.id === id);
        if (a >= 0 && b >= 0) {
          for (let i = Math.min(a, b); i <= Math.max(a, b); i++) next.add(items[i].id);
          return next;
        }
      }
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
    lastClicked.current = id;
  }, [items]);

  const toggleAll = useCallback(() => {
    setSelected(prev => items.every(t => prev.has(t.id)) ? new Set() : new Set(items.map(t => t.id)));
  }, [items]);

  const onSort = (key: string) => {
    if (f.sort === key) setF({ order: f.order === 'asc' ? 'desc' : 'asc' });
    else setF({ sort: key, order: key === 'counterparty' || key === 'category' ? 'asc' : 'desc' });
  };

  // Endlos-Scrollen
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting && hasNextPage && !isFetchingNextPage) fetchNextPage();
    }, { rootMargin: '400px' });
    io.observe(el);
    return () => io.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  const [open, setOpen] = useState<Transaction | null>(null);
  // Offenes Detail aktuell halten, wenn sich die Daten ändern
  const openTx = open ? items.find(t => t.id === open.id) ?? open : null;

  const [bulkCategory, setBulkCategory] = useState('');
  const runBulk = (data: { category?: string; is_transfer?: boolean }, msg: string) => {
    bulk.mutate({ ids: [...selected], ...data }, {
      onSuccess: (r) => { toast(`${r.updated} ${msg}`); setSelected(new Set()); setBulkCategory(''); },
      onError: (e) => toast((e as Error).message, 'error'),
    });
  };

  const net = (head?.income ?? 0) - (head?.expenses ?? 0);

  return (
    <>
      <FilterBar value={f} onChange={setF} categories={categoryList} exportHref={`/api/transactions/export.csv?${qs}`} />

      {/* Kennzahlen zum aktuellen Filter */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 mb-3 text-[13px]">
        <span className="text-text font-semibold">{head ? head.total.toLocaleString('de-DE') : '…'} Buchungen</span>
        {head && (
          <>
            <span className="text-accent tabular-nums">Einnahmen {formatEUR(head.income)}</span>
            <span className="text-exp-red tabular-nums">Ausgaben {formatEUR(head.expenses)}</span>
            <span className={`tabular-nums font-medium ${net >= 0 ? 'text-accent' : 'text-exp-red'}`}>Saldo {formatEUR(net, { sign: true })}</span>
          </>
        )}
      </div>

      {selected.size > 0 && (
        <div className="sticky top-0 z-20 mb-3 flex flex-wrap items-center gap-2 px-4 py-2.5 rounded-xl bg-text text-surface shadow-card-hover">
          <span className="text-[13px] font-medium">{selected.size} ausgewählt</span>
          <select
            value={bulkCategory}
            onChange={(e) => setBulkCategory(e.target.value)}
            className="bg-surface text-text text-[13px] px-2 py-1.5 rounded-lg"
          >
            <option value="">Kategorie wählen…</option>
            {categoryList.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
          <button
            disabled={!bulkCategory || bulk.isPending}
            onClick={() => runBulk({ category: bulkCategory }, 'Buchungen neu kategorisiert')}
            className="text-[13px] font-medium px-3 py-1.5 rounded-lg bg-accent text-white disabled:opacity-50"
          >
            Zuweisen
          </button>
          <button
            onClick={() => runBulk({ is_transfer: true }, 'als Umbuchung markiert')}
            className="text-[13px] px-3 py-1.5 rounded-lg bg-surface/15 hover:bg-surface/25 flex items-center gap-1.5"
          >
            <ArrowLeftRight size={13} /> Als Umbuchung
          </button>
          <button onClick={() => setSelected(new Set())} className="ml-auto p-1.5 rounded-lg hover:bg-surface/15" aria-label="Auswahl aufheben">
            <X size={15} />
          </button>
        </div>
      )}

      <div className="bg-surface rounded-2xl shadow-card overflow-hidden">
        <div className="overflow-x-auto">
          {isLoading ? (
            <div className="flex items-center justify-center gap-2 py-16 text-text-3 text-[13px]">
              <Loader2 size={16} className="animate-spin" /> Lade Buchungen…
            </div>
          ) : (
            <TransactionTable
              transactions={items}
              selected={selected}
              onToggleSelect={toggle}
              onToggleAll={toggleAll}
              sort={f.sort}
              order={f.order}
              onSort={onSort}
              onOpen={setOpen}
            />
          )}
        </div>
        <div ref={sentinel} />
        {isFetchingNextPage && (
          <div className="flex items-center justify-center gap-2 py-4 text-text-3 text-[12px]">
            <Loader2 size={14} className="animate-spin" /> Lade weitere…
          </div>
        )}
        {head && !hasNextPage && items.length > 0 && head.total > 100 && (
          <div className="py-3 text-center text-[12px] text-text-3">Alle {head.total.toLocaleString('de-DE')} Buchungen geladen</div>
        )}
      </div>

      <TransactionDrawer
        tx={openTx}
        onClose={() => setOpen(null)}
        onFilterCounterparty={(cp) => setF({ ...TX_FILTER_DEFAULTS, counterparty: cp })}
      />
    </>
  );
}
