import { Fragment } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { fmtDate, fmt } from '../../lib/format';
import { CategoryTag } from './CategoryTag';
import { TransactionDetails } from './TransactionDetails';
import type { Transaction } from '../../api/hooks';

export type TransactionSortField = 'date' | 'amount' | 'category' | 'counterparty' | 'type' | 'bank';
export type TransactionSortDir = 'asc' | 'desc';

interface TransactionTableProps {
  transactions: Transaction[];
  sortBy: TransactionSortField;
  sortDir: TransactionSortDir;
  onSortChange: (field: TransactionSortField) => void;
}

export function TransactionTable({ transactions, sortBy, sortDir, onSortChange }: TransactionTableProps) {
  if (!transactions.length) {
    return (
      <div className="text-center py-16 text-text-3">
        <div className="text-3xl mb-3 opacity-40">&#9675;</div>
        <div className="text-[14px]">Keine Transaktionen gefunden</div>
      </div>
    );
  }

  return (
    <>
      {/* Desktop table */}
      <table className="w-full table-fixed border-collapse hidden md:table">
        <colgroup>
          <col className="w-[96px]" />
          <col className="hidden xl:table-column xl:w-[132px]" />
          <col />
          <col className="hidden 2xl:table-column 2xl:w-[190px]" />
          <col className="w-[146px] lg:w-[166px]" />
          <col className="w-[112px]" />
        </colgroup>
        <thead>
          <tr className="bg-surface">
            <SortableHeader field="date" label="Datum" sortBy={sortBy} sortDir={sortDir} onSortChange={onSortChange} />
            <SortableHeader field="bank" label="Konto" className="hidden xl:table-cell" sortBy={sortBy} sortDir={sortDir} onSortChange={onSortChange} />
            <SortableHeader field="counterparty" label="Gegenkonto / Beschreibung" sortBy={sortBy} sortDir={sortDir} onSortChange={onSortChange} />
            <SortableHeader field="type" label="Typ" className="hidden 2xl:table-cell" sortBy={sortBy} sortDir={sortDir} onSortChange={onSortChange} />
            <SortableHeader field="category" label="Kategorie" sortBy={sortBy} sortDir={sortDir} onSortChange={onSortChange} />
            <SortableHeader field="amount" label="Betrag" align="right" sortBy={sortBy} sortDir={sortDir} onSortChange={onSortChange} />
          </tr>
        </thead>
        <tbody>
          {transactions.map((tx) => (
            <Fragment key={tx.id}>
              <tr className="hover:bg-surface-2/40 transition-colors">
                <td className="px-4 pt-3 pb-2 border-t border-border/60 text-[13px] text-text-2 whitespace-nowrap align-top overflow-hidden">
                  {fmtDate(tx.bu_date)}
                </td>
                <td className="hidden xl:table-cell px-4 pt-3 pb-2 border-t border-border/60 text-[13px] text-text-2 align-top overflow-hidden">
                  <div className="truncate" title={tx.bank_name || tx.account_number || undefined}>
                    {tx.bank_name || tx.account_number || '\u2014'}
                  </div>
                </td>
                <td className="px-4 pt-3 pb-2 border-t border-border/60 text-[13px] align-top overflow-hidden">
                  <div className="font-medium text-text truncate" title={tx.counterparty || undefined}>
                    {tx.counterparty || '\u2014'}
                  </div>
                  <div className="text-[12px] text-text-3 truncate" title={tx.description || undefined}>
                    {tx.description || '\u2014'}
                  </div>
                </td>
                <td className="hidden 2xl:table-cell px-4 pt-3 pb-2 border-t border-border/60 text-[13px] align-top overflow-hidden">
                  <DirectionBadge transaction={tx} />
                </td>
                <td className="px-4 pt-3 pb-2 border-t border-border/60 text-[13px] align-top overflow-hidden">
                  <CategoryTag transaction={tx} />
                </td>
                <td
                  className={`px-4 pt-3 pb-2 border-t border-border/60 text-[13px] text-right whitespace-nowrap font-semibold align-top overflow-hidden ${
                    tx.direction === 'credit' ? 'text-accent' : 'text-exp-red'
                  }`}
                >
                  {tx.direction === 'credit' ? '+' : '\u2212'} {fmt(tx.amount)}
                </td>
              </tr>
              <tr>
                <td colSpan={6} className="px-4 pb-4">
                  <TransactionDetails transaction={tx} compact />
                </td>
              </tr>
            </Fragment>
          ))}
        </tbody>
      </table>

      {/* Mobile card list */}
      <div className="md:hidden divide-y divide-border/60">
        {transactions.map((tx) => (
          <div key={tx.id} className="px-4 py-3">
            {/* Row 1: Counterparty + Amount */}
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium text-text truncate">
                  {tx.counterparty || '\u2014'}
                </div>
              </div>
              <span
                className={`text-[14px] font-semibold whitespace-nowrap shrink-0 ${
                  tx.direction === 'credit' ? 'text-accent' : 'text-exp-red'
                }`}
              >
                {tx.direction === 'credit' ? '+' : '\u2212'} {fmt(tx.amount)}
              </span>
            </div>
            {/* Row 2: Description (if present) */}
            {tx.description && (
              <div className="text-[12px] text-text-3 truncate mt-0.5">
                {tx.description}
              </div>
            )}
            {/* Row 3: Date + Type + Category */}
            <div className="flex items-center gap-2 mt-1.5 flex-wrap">
              <span className="text-[11px] text-text-3">{fmtDate(tx.bu_date)}</span>
              <DirectionBadge transaction={tx} compact />
              <CategoryTag transaction={tx} />
            </div>
            <div className="mt-2">
              <TransactionDetails transaction={tx} compact />
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

function SortableHeader({
  field,
  label,
  align = 'left',
  className = '',
  sortBy,
  sortDir,
  onSortChange,
}: {
  field: TransactionSortField;
  label: string;
  align?: 'left' | 'right';
  className?: string;
  sortBy: TransactionSortField;
  sortDir: TransactionSortDir;
  onSortChange: (field: TransactionSortField) => void;
}) {
  const active = sortBy === field;
  const Icon = active ? (sortDir === 'asc' ? ArrowUp : ArrowDown) : ArrowUpDown;

  return (
    <th className={`px-4 py-3 border-b border-border whitespace-nowrap overflow-hidden ${align === 'right' ? 'text-right' : 'text-left'} ${className}`}>
      <button
        type="button"
        onClick={() => onSortChange(field)}
        className={`max-w-full inline-flex items-center gap-1.5 text-[11px] uppercase tracking-wider font-semibold transition-colors ${
          active ? 'text-text' : 'text-text-3 hover:text-text-2'
        } ${align === 'right' ? 'justify-end' : 'justify-start'}`}
      >
        <span className="truncate">{label}</span>
        <Icon size={12} className="shrink-0" />
      </button>
    </th>
  );
}

function DirectionBadge({ transaction, compact = false }: { transaction: Transaction; compact?: boolean }) {
  return (
    <span
      className={`inline-block rounded-lg tracking-wide font-medium ${
        compact ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-0.5 text-[11px]'
      } ${
        transaction.direction === 'credit'
          ? 'bg-accent/8 text-accent'
          : 'bg-exp-red/8 text-exp-red'
      }`}
    >
      {transaction.type || (transaction.direction === 'credit' ? 'Einnahme' : 'Ausgabe')}
    </span>
  );
}
