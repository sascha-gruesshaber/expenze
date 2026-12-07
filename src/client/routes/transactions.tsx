import { createFileRoute } from '@tanstack/react-router';
import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { ArrowLeftRight, X } from 'lucide-react';
import {
  useTransactionPage, useCategoryList, useBulkUpdateTransactions, useRestoreTransactions,
  transactionQueryString, transactionFilterObject, type Transaction, type TxSnapshot,
} from '../api/hooks';
import { FilterBar } from '../components/transactions/FilterBar';
import { TransactionTable } from '../components/transactions/TransactionTable';
import { TransactionDrawer } from '../components/transactions/TransactionDrawer';
import { useFilters } from '../lib/filterContext';
import { useUrlState, validateTxSearch, TX_FILTER_DEFAULTS, type TxFilterState } from '../lib/urlState';
import { CATEGORY_SOURCE_LABELS } from '../lib/labels';
import { Button } from '../components/ui/Button';
import { EmptyState, Loading } from '../components/ui/States';
import { formatEUR, fmtDate, monthLong } from '../lib/format';
import { useToast } from '../components/layout/Toast';

export const Route = createFileRoute('/transactions')({
  validateSearch: validateTxSearch,
  component: TransactionsPage,
});

const LABELS: Record<string, (v: string) => string> = {
  search: (v) => `Suche „${v}“`,
  direction: (v) => (v === 'credit' ? 'nur Einnahmen' : 'nur Ausgaben'),
  category: (v) => `Kategorie ${v}`,
  counterparty: (v) => `Empfänger ${v}`,
  min: (v) => `ab ${v} €`,
  max: (v) => `bis ${v} €`,
  source: (v) => `Kategorie: ${CATEGORY_SOURCE_LABELS[v] ?? v}`,
  transfer: (v) => ({ only: 'nur Umbuchungen', open: 'Umbuchungen ohne Gegenkonto' }[v] || 'ohne Umbuchungen'),
  import_id: () => 'aus einem Import',
};

function TransactionsPage() {
  const { filters: globalFilters } = useFilters();
  const [f, setF] = useUrlState<TxFilterState>(TX_FILTER_DEFAULTS);
  const query = { ...globalFilters, ...f };
  const { data, fetchNextPage, hasNextPage, isFetchingNextPage, isLoading } = useTransactionPage(query);
  const { data: categoryList = [] } = useCategoryList();
  const bulk = useBulkUpdateTransactions();
  const restore = useRestoreTransactions();
  const { toast } = useToast();

  const items = useMemo(() => data?.pages.flatMap(p => p.items) ?? [], [data]);
  const head = data?.pages[0];
  const qs = transactionQueryString(query);

  // Auswahl (mit Shift-Klick für Bereiche) und „alle Treffer“; bei Filterwechsel zurücksetzen
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [allMatches, setAllMatches] = useState(false);
  const lastClicked = useRef<number | null>(null);
  useEffect(() => { setSelected(new Set()); setAllMatches(false); }, [qs]);
  // Was nicht mehr in der Liste steht (z. B. nach einer Änderung aus dem Filter gefallen), ist nicht mehr ausgewählt:
  // Sonst träfe die nächste Sammelaktion unsichtbare Buchungen
  useEffect(() => {
    setSelected(prev => {
      if (prev.size === 0) return prev;
      const loaded = new Set(items.map(t => t.id));
      const next = new Set([...prev].filter(id => loaded.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [items]);

  const toggle = useCallback((id: number, shift: boolean) => {
    // Bereich außerhalb des State-Updaters berechnen (sonst ist lastClicked schon überschrieben)
    const anchor = lastClicked.current;
    lastClicked.current = id;
    setAllMatches(false);
    let range: number[] | null = null;
    if (shift && anchor !== null) {
      const a = items.findIndex(t => t.id === anchor);
      const b = items.findIndex(t => t.id === id);
      if (a >= 0 && b >= 0) range = items.slice(Math.min(a, b), Math.max(a, b) + 1).map(t => t.id);
    }
    setSelected(prev => {
      // Aus „alle Treffer“ heraus: angezeigt waren alle Zeilen als gewählt, davon geht die Änderung aus
      const next = new Set(allMatches ? items.map(t => t.id) : prev);
      if (range) range.forEach(r => next.add(r));
      else if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, [items, allMatches]);

  const toggleAll = useCallback(() => {
    setAllMatches(false);
    setSelected(prev => allMatches || items.every(t => prev.has(t.id)) ? new Set() : new Set(items.map(t => t.id)));
  }, [items, allMatches]);

  const clearSelection = () => { setSelected(new Set()); setAllMatches(false); };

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

  const undo = (previous: TxSnapshot[]) => restore.mutate(previous, {
    onSuccess: (r) => toast(`${r.restored} Buchungen zurückgesetzt`),
    onError: (e) => toast((e as Error).message, 'error'),
  });

  const [bulkCategory, setBulkCategory] = useState('');
  const runBulk = (change: { category?: string; is_transfer?: boolean }, msg: string) => {
    const target = allMatches ? { filter: transactionFilterObject(query) } : { ids: [...selected] };
    bulk.mutate({ ...target, ...change }, {
      onSuccess: (r) => {
        toast(`${r.updated} ${msg}`, 'success', { actions: [{ label: 'Rückgängig', onClick: () => undo(r.previous) }] });
        clearSelection();
        setBulkCategory('');
      },
      onError: (e) => toast((e as Error).message, 'error'),
    });
  };

  const bulkToolCls = 'h-8 text-[13px] px-2 sm:px-3 rounded-lg bg-surface/15 hover:bg-surface/25 flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer max-sm:flex-1';
  const clearButton = (cls: string) => (
    <button onClick={clearSelection} className={`p-1.5 rounded-lg hover:bg-surface/15 cursor-pointer ${cls}`} aria-label="Auswahl aufheben">
      <X size={15} />
    </button>
  );

  const total = head?.total ?? 0;
  const selectedCount = allMatches ? total : selected.size;
  const pageFullySelected = items.length > 0 && items.every(t => selected.has(t.id));
  const net = (head?.income ?? 0) - (head?.expenses ?? 0);

  // Aktive Filter für den Leerzustand benennen
  const activeFilters = [
    ...(Object.keys(LABELS) as (keyof TxFilterState)[]).filter(k => f[k]).map(k => LABELS[k](f[k])),
    ...(globalFilters.month && globalFilters.year ? [monthLong(`${globalFilters.year}-${globalFilters.month.padStart(2, '0')}`)] : globalFilters.year ? [`Jahr ${globalFilters.year}`] : []),
    ...(globalFilters.dateFrom || globalFilters.dateTo ? [`Zeitraum ${globalFilters.dateFrom ? fmtDate(globalFilters.dateFrom) : '…'} – ${globalFilters.dateTo ? fmtDate(globalFilters.dateTo) : '…'}`] : []),
    ...(globalFilters.account ? ['ausgewähltes Konto'] : []),
  ];
  const pageFilterActive = (Object.keys(TX_FILTER_DEFAULTS) as (keyof TxFilterState)[]).some(k => k !== 'sort' && k !== 'order' && f[k] !== TX_FILTER_DEFAULTS[k]);

  return (
    <>
      <FilterBar value={f} onChange={setF} categories={categoryList} exportHref={`/api/transactions/export.csv?${qs}`} />

      {/* Summen ohne Umbuchungen, wie in der Übersicht */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 mb-3 text-[13px]">
        <span className="text-text font-semibold">{head ? total.toLocaleString('de-DE') : '…'} Buchungen</span>
        {f.import_id && (
          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-accent/8 text-accent text-[12px]">
            aus Import #{f.import_id}
            <button onClick={() => setF({ import_id: '' })} aria-label="Import-Filter entfernen"><X size={12} /></button>
          </span>
        )}
        {head && (
          <>
            <span className="text-good">Einnahmen {formatEUR(head.income)}</span>
            <span className="text-text">Ausgaben {formatEUR(head.expenses)}</span>
            <span className={` font-medium ${net >= 0 ? 'text-good' : 'text-exp-red'}`}>Saldo {formatEUR(net, { sign: true })}</span>
            {!!head.transfers && f.transfer !== 'only' && f.transfer !== 'open' && (
              <span className="text-text-3 text-[12px]" title="Umbuchungen zwischen eigenen Konten zählen nicht als Einnahmen oder Ausgaben">
                davon {head.transfers} Umbuchung{head.transfers === 1 ? '' : 'en'} (nicht in den Summen)
              </span>
            )}
          </>
        )}
      </div>

      {selectedCount > 0 && (
        // Am Handy drei saubere Zeilen (Auswahl, Kategorie zuweisen, Umbuchung) statt eines zerfallenden Umbruchs
        <div className="sticky top-[62px] z-[5] mb-3 flex flex-wrap items-center gap-2 px-3 sm:px-4 py-2.5 rounded-xl bg-text text-surface shadow-card-hover">
          <div className="flex items-center gap-x-3 gap-y-1 flex-wrap max-sm:w-full">
            <span className="text-[13px] font-medium max-sm:flex-1">
              {allMatches ? `Alle ${total.toLocaleString('de-DE')} Treffer ausgewählt` : `${selected.size} ausgewählt`}
            </span>
            {clearButton('sm:hidden')}
            {!allMatches && pageFullySelected && total > selected.size && (
              <button onClick={() => setAllMatches(true)} className="text-[12px] underline underline-offset-2 opacity-90 hover:opacity-100 cursor-pointer max-sm:basis-full max-sm:text-left">
                Alle {total.toLocaleString('de-DE')} Treffer auswählen
              </button>
            )}
          </div>
          <div className="flex items-center gap-2 max-sm:w-full">
            <select
              value={bulkCategory}
              onChange={(e) => setBulkCategory(e.target.value)}
              aria-label="Kategorie für die Auswahl"
              className="h-8 bg-surface text-text text-[13px] px-2 rounded-lg max-sm:flex-1 max-sm:min-w-0"
            >
              <option value="">Kategorie wählen…</option>
              {categoryList.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
            {/* Auf der dunklen Leiste wäre ein Knopf in Akzentfarbe unsichtbar: Fläche und Schrift getauscht */}
            <button
              disabled={!bulkCategory || bulk.isPending}
              onClick={() => runBulk({ category: bulkCategory }, 'Buchungen neu kategorisiert')}
              className="h-8 text-[13px] font-medium px-3 rounded-lg bg-surface text-text cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Zuweisen
            </button>
          </div>
          <div className="flex items-center gap-2 max-sm:w-full">
            <button
              disabled={bulk.isPending}
              onClick={() => runBulk({ is_transfer: true }, 'als Umbuchung markiert')}
              className={bulkToolCls}
            >
              <ArrowLeftRight size={13} /> <span><span className="max-sm:sr-only">Als </span>Umbuchung</span>
            </button>
            <button
              disabled={bulk.isPending}
              onClick={() => runBulk({ is_transfer: false }, 'nicht mehr als Umbuchung markiert')}
              className={bulkToolCls}
            >
              Keine Umbuchung
            </button>
          </div>
          {clearButton('max-sm:hidden ml-auto')}
        </div>
      )}

      <div className="bg-surface rounded-2xl shadow-card overflow-hidden">
        <div className="overflow-x-auto">
          {isLoading ? (
            <Loading label="Lade Buchungen…" className="py-16" />
          ) : items.length === 0 ? (
            <EmptyState
              title="Keine Buchungen gefunden"
              text={activeFilters.length > 0
                ? <>Aktive Filter: {activeFilters.join(' · ')}{!pageFilterActive && <><br />Zeitraum oder Konto oben ändern.</>}</>
                : 'Importiere einen Kontoauszug, um loszulegen.'}
              action={pageFilterActive && <Button onClick={() => setF({ ...TX_FILTER_DEFAULTS, sort: f.sort, order: f.order })}>Filter zurücksetzen</Button>}
              className="py-14"
            />
          ) : (
            <TransactionTable
              transactions={items}
              selected={allMatches ? new Set(items.map(t => t.id)) : selected}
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
        {isFetchingNextPage && <Loading label="Lade weitere…" className="py-4" />}
        {head && !hasNextPage && items.length > 0 && total > 100 && (
          <div className="py-3 text-center text-[12px] text-text-3">Alle {total.toLocaleString('de-DE')} Buchungen geladen</div>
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
