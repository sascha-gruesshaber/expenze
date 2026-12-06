import { createFileRoute } from '@tanstack/react-router';
import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { Loader2, ArrowLeftRight, X } from 'lucide-react';
import {
  useTransactionPage, useCategoryList, useBulkUpdateTransactions, useRestoreTransactions,
  transactionQueryString, transactionFilterObject, type Transaction, type TxSnapshot,
} from '../api/hooks';
import { FilterBar, TX_FILTER_DEFAULTS, type TxFilterState } from '../components/transactions/FilterBar';
import { TransactionTable } from '../components/transactions/TransactionTable';
import { TransactionDrawer } from '../components/transactions/TransactionDrawer';
import { useFilters } from '../lib/filterContext';
import { useUrlState } from '../lib/urlState';
import { formatEUR, fmtDate } from '../lib/format';
import { useToast } from '../components/layout/Toast';

export const Route = createFileRoute('/transactions')({
  component: TransactionsPage,
});

const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const LABELS: Record<string, (v: string) => string> = {
  search: (v) => `Suche „${v}“`,
  direction: (v) => (v === 'credit' ? 'nur Einnahmen' : 'nur Ausgaben'),
  category: (v) => `Kategorie ${v}`,
  counterparty: (v) => `Empfänger ${v}`,
  min: (v) => `ab ${v} €`,
  max: (v) => `bis ${v} €`,
  source: (v) => ({ user: 'von dir gesetzt', ai: 'von der KI', rule: 'durch Regel', none: 'unbestimmt' }[v] || v),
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

  const total = head?.total ?? 0;
  const selectedCount = allMatches ? total : selected.size;
  const pageFullySelected = items.length > 0 && items.every(t => selected.has(t.id));
  const net = (head?.income ?? 0) - (head?.expenses ?? 0);

  // Aktive Filter für den Leerzustand benennen
  const activeFilters = [
    ...(Object.keys(LABELS) as (keyof TxFilterState)[]).filter(k => f[k]).map(k => LABELS[k](f[k])),
    ...(globalFilters.month && globalFilters.year ? [`${MONTHS[parseInt(globalFilters.month) - 1]} ${globalFilters.year}`] : globalFilters.year ? [`Jahr ${globalFilters.year}`] : []),
    ...(globalFilters.dateFrom || globalFilters.dateTo ? [`Zeitraum ${globalFilters.dateFrom ? fmtDate(globalFilters.dateFrom) : '…'} – ${globalFilters.dateTo ? fmtDate(globalFilters.dateTo) : '…'}`] : []),
    ...(globalFilters.account ? ['ausgewähltes Konto'] : []),
  ];
  const pageFilterActive = Object.entries(f).some(([k, v]) => k !== 'sort' && k !== 'order' && v !== (TX_FILTER_DEFAULTS as any)[k]);

  return (
    <>
      <FilterBar value={f} onChange={setF} categories={categoryList} exportHref={`/api/transactions/export.csv?${qs}`} />

      {/* Kennzahlen zum aktuellen Filter (Summen ohne Umbuchungen, wie im Dashboard) */}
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
            <span className="text-accent tabular-nums">Einnahmen {formatEUR(head.income)}</span>
            <span className="text-exp-red tabular-nums">Ausgaben {formatEUR(head.expenses)}</span>
            <span className={`tabular-nums font-medium ${net >= 0 ? 'text-accent' : 'text-exp-red'}`}>Saldo {formatEUR(net, { sign: true })}</span>
            {!!head.transfers && f.transfer !== 'only' && f.transfer !== 'open' && (
              <span className="text-text-3 text-[12px]" title="Umbuchungen zwischen eigenen Konten zählen nicht als Einnahmen oder Ausgaben">
                davon {head.transfers} Umbuchung{head.transfers === 1 ? '' : 'en'} (nicht in den Summen)
              </span>
            )}
          </>
        )}
      </div>

      {selectedCount > 0 && (
        <div className="sticky top-[62px] z-[5] mb-3 flex flex-wrap items-center gap-2 px-4 py-2.5 rounded-xl bg-text text-surface shadow-card-hover">
          <span className="text-[13px] font-medium">
            {allMatches ? `Alle ${total.toLocaleString('de-DE')} Treffer ausgewählt` : `${selected.size} ausgewählt`}
          </span>
          {!allMatches && pageFullySelected && total > selected.size && (
            <button onClick={() => setAllMatches(true)} className="text-[12px] underline underline-offset-2 opacity-90 hover:opacity-100">
              Alle {total.toLocaleString('de-DE')} Treffer auswählen
            </button>
          )}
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
            disabled={bulk.isPending}
            onClick={() => runBulk({ is_transfer: true }, 'als Umbuchung markiert')}
            className="text-[13px] px-3 py-1.5 rounded-lg bg-surface/15 hover:bg-surface/25 flex items-center gap-1.5"
          >
            <ArrowLeftRight size={13} /> Als Umbuchung
          </button>
          <button
            disabled={bulk.isPending}
            onClick={() => runBulk({ is_transfer: false }, 'nicht mehr als Umbuchung markiert')}
            className="text-[13px] px-3 py-1.5 rounded-lg bg-surface/15 hover:bg-surface/25"
          >
            Keine Umbuchung
          </button>
          <button onClick={clearSelection} className="ml-auto p-1.5 rounded-lg hover:bg-surface/15" aria-label="Auswahl aufheben">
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
          ) : items.length === 0 ? (
            <div className="text-center py-14 px-6">
              <div className="text-[14px] text-text font-medium mb-1">Keine Buchungen gefunden</div>
              {activeFilters.length > 0 ? (
                <>
                  <div className="text-[13px] text-text-2 mb-4">Aktive Filter: {activeFilters.join(' · ')}</div>
                  {pageFilterActive && (
                    <button
                      onClick={() => setF({ ...TX_FILTER_DEFAULTS, sort: f.sort, order: f.order })}
                      className="text-[13px] font-medium px-3 py-1.5 rounded-lg bg-accent text-white"
                    >
                      Filter zurücksetzen
                    </button>
                  )}
                  {!pageFilterActive && <div className="text-[12px] text-text-3">Zeitraum oder Konto oben ändern.</div>}
                </>
              ) : (
                <div className="text-[13px] text-text-2">Importiere eine Bankdatei, um loszulegen.</div>
              )}
            </div>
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
        {isFetchingNextPage && (
          <div className="flex items-center justify-center gap-2 py-4 text-text-3 text-[12px]">
            <Loader2 size={14} className="animate-spin" /> Lade weitere…
          </div>
        )}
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
