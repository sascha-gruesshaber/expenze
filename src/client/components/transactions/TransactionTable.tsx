import { ArrowDown, ArrowUp, ArrowLeftRight, Bot, Lock, StickyNote, Wand2 } from 'lucide-react';
import { fmtDate, fmt } from '../../lib/format';
import { CategoryTag } from './CategoryTag';
import type { Transaction } from '../../api/hooks';

interface TransactionTableProps {
  transactions: Transaction[];
  /** Mit Auswahl-Checkboxen */
  selected?: Set<number>;
  onToggleSelect?: (id: number, shiftKey: boolean) => void;
  onToggleAll?: () => void;
  /** Sortierung (nur Anzeige + Klick) */
  sort?: string;
  order?: string;
  onSort?: (key: string) => void;
  onOpen?: (tx: Transaction) => void;
}

/** Kleines Symbol, wer die Kategorie gesetzt hat. */
export function SourceIcon({ tx }: { tx: Transaction }) {
  // Die Herkunft zuerst: Ein übernommener KI-Vorschlag ist festgeschrieben, kommt aber von der KI
  if (tx.category_source === 'user') return <span title="Von dir festgelegt"><Lock size={11} className="text-text-3" /></span>;
  if (tx.category_source === 'ai') return <span title={tx.category_locked ? 'Von der KI vorgeschlagen, von dir übernommen' : 'Von der KI gesetzt'}><Bot size={11} className="text-purple-400" /></span>;
  if (tx.category_source === 'rule') return <span title="Durch eine Regel gesetzt"><Wand2 size={11} className="text-text-3" /></span>;
  if (tx.category_locked) return <span title="Festgelegt"><Lock size={11} className="text-text-3" /></span>;
  return null;
}

function SortHeader({ label, k, sort, order, onSort, align = 'left' }: { label: string; k: string; sort?: string; order?: string; onSort?: (k: string) => void; align?: 'left' | 'right' }) {
  const active = sort === k;
  return (
    <th className={`text-${align} text-[11px] uppercase tracking-wider text-text-3 font-semibold px-4 py-3 border-b border-border whitespace-nowrap`}>
      {onSort ? (
        <button onClick={() => onSort(k)} className={`inline-flex items-center gap-1 uppercase tracking-wider hover:text-text-2 ${active ? 'text-text-2' : ''}`}>
          {label}
          {active && (order === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
        </button>
      ) : label}
    </th>
  );
}

/** Umbuchungen haben keine Kategorie: Stattdessen steht da, von welchem oder an welches eigene Konto. */
export function TransferTag({ tx }: { tx: Transaction }) {
  const arrow = tx.direction === 'credit' ? '←' : '→';
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-exp-blue/10 text-exp-blue max-w-[220px]">
      <ArrowLeftRight size={11} className="shrink-0" />
      <span className="truncate">{tx.transfer_account_name ? `${arrow} ${tx.transfer_account_name}` : 'Umbuchung · Gegenkonto offen'}</span>
    </span>
  );
}

export function TransactionTable({ transactions, selected, onToggleSelect, onToggleAll, sort, order, onSort, onOpen }: TransactionTableProps) {
  if (!transactions.length) {
    return (
      <div className="text-center py-16 text-text-3">
        <div className="text-3xl mb-3 opacity-40">&#9675;</div>
        <div className="text-[14px]">Keine Transaktionen gefunden</div>
      </div>
    );
  }

  const selectable = !!selected && !!onToggleSelect;
  const allSelected = selectable && transactions.every(t => selected!.has(t.id));
  const isTransfer = (tx: Transaction) => !!Number(tx.is_transfer);

  return (
    <>
      <table className="w-full border-collapse hidden md:table">
        <thead>
          <tr>
            {selectable && (
              <th className="w-10 px-4 py-3 border-b border-border">
                <input type="checkbox" checked={allSelected} onChange={onToggleAll} className="accent-accent" aria-label="Alle auswählen" />
              </th>
            )}
            <SortHeader label="Datum" k="date" sort={sort} order={order} onSort={onSort} />
            <SortHeader label="Gegenkonto / Beschreibung" k="counterparty" sort={sort} order={order} onSort={onSort} />
            <SortHeader label="Kategorie" k="category" sort={sort} order={order} onSort={onSort} />
            <SortHeader label="Betrag" k="amount" sort={sort} order={order} onSort={onSort} align="right" />
          </tr>
        </thead>
        <tbody>
          {transactions.map((tx) => {
            const isSel = selected?.has(tx.id);
            return (
              <tr
                key={tx.id}
                onClick={() => onOpen?.(tx)}
                tabIndex={onOpen ? 0 : undefined}
                onKeyDown={(e) => { if (onOpen && e.key === 'Enter' && e.target === e.currentTarget) { e.preventDefault(); onOpen(tx); } }}
                aria-label={onOpen ? `${tx.counterparty || 'Buchung'} öffnen` : undefined}
                className={`transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${onOpen ? 'cursor-pointer' : ''} ${isSel ? 'bg-accent/5' : 'hover:bg-surface-2/50'} ${isTransfer(tx) ? 'opacity-70' : ''}`}
              >
                {selectable && (
                  <td
                    className="px-4 py-3 border-b border-border/60 select-none"
                    onMouseDown={(e) => { if (e.shiftKey) e.preventDefault(); }}
                    onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) onToggleSelect!(tx.id, e.shiftKey); }}
                  >
                    <input
                      type="checkbox" checked={!!isSel} readOnly
                      onClick={(e) => { e.stopPropagation(); onToggleSelect!(tx.id, e.shiftKey); }}
                      onKeyDown={(e) => e.stopPropagation()}
                      className="accent-accent cursor-pointer" aria-label="Auswählen"
                    />
                  </td>
                )}
                <td className="px-4 py-3 border-b border-border/60 text-[13px] text-text-2 whitespace-nowrap align-top">
                  {fmtDate(tx.bu_date)}
                  {tx.account_name && <div className="text-[11px] text-text-3 truncate max-w-[120px]">{tx.account_name}</div>}
                </td>
                <td className="px-4 py-3 border-b border-border/60 text-[13px]">
                  <div className="flex items-center gap-1.5">
                    <span className="font-medium text-text">{tx.counterparty || '—'}</span>
                    {isTransfer(tx) && <span title="Umbuchung zwischen eigenen Konten"><ArrowLeftRight size={12} className="text-exp-blue" /></span>}
                    {tx.note && <span title={tx.note}><StickyNote size={12} className="text-exp-amber" /></span>}
                  </div>
                  <div className="text-[12px] text-text-3 max-w-[460px] overflow-hidden text-ellipsis whitespace-nowrap">
                    {tx.type && !(tx.description || '').startsWith(tx.type) && <span className="text-text-3/80">{tx.type} · </span>}
                    {tx.description || tx.purpose || ''}
                  </div>
                </td>
                <td className="px-4 py-3 border-b border-border/60 text-[13px]" onClick={(e) => e.stopPropagation()}>
                  <div className="flex items-center gap-1.5">
                    {isTransfer(tx) ? <TransferTag tx={tx} /> : <><CategoryTag transaction={tx} /><SourceIcon tx={tx} /></>}
                  </div>
                </td>
                <td className={`px-4 py-3 border-b border-border/60 text-[13px] text-right whitespace-nowrap font-semibold tabular-nums ${tx.direction === 'credit' ? 'text-accent' : 'text-exp-red'}`}>
                  {tx.direction === 'credit' ? '+' : '−'} {fmt(tx.amount)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {/* Mobil: Karten */}
      <div className="md:hidden divide-y divide-border/60">
        {transactions.map((tx) => (
          <div key={tx.id} className={`px-4 py-3 ${selected?.has(tx.id) ? 'bg-accent/5' : ''}`} onClick={() => onOpen?.(tx)}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1 flex items-center gap-2">
                {selectable && (
                  // Großes Tippziel: ein Fehltipp daneben öffnete sonst die Buchung
                  <label className="-m-2 p-2 shrink-0 flex items-center" onClick={(e) => e.stopPropagation()}>
                    <input
                      type="checkbox" checked={!!selected!.has(tx.id)}
                      onClick={(e) => { e.stopPropagation(); onToggleSelect!(tx.id, e.shiftKey); }} readOnly
                      className="accent-accent w-[18px] h-[18px]" aria-label="Auswählen"
                    />
                  </label>
                )}
                <div className="text-[13px] font-medium text-text truncate">{tx.counterparty || '—'}</div>
                {isTransfer(tx) && <ArrowLeftRight size={12} className="text-exp-blue shrink-0" />}
              </div>
              <span className={`text-[14px] font-semibold whitespace-nowrap shrink-0 tabular-nums ${tx.direction === 'credit' ? 'text-accent' : 'text-exp-red'}`}>
                {tx.direction === 'credit' ? '+' : '−'} {fmt(tx.amount)}
              </span>
            </div>
            {(tx.description || tx.purpose) && <div className="text-[12px] text-text-3 truncate mt-0.5">{tx.description || tx.purpose}</div>}
            <div className="flex items-center gap-2 mt-1.5 flex-wrap" onClick={(e) => e.stopPropagation()}>
              <span className="text-[11px] text-text-3">{fmtDate(tx.bu_date)}</span>
              {isTransfer(tx) ? <TransferTag tx={tx} /> : <><CategoryTag transaction={tx} /><SourceIcon tx={tx} /></>}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
