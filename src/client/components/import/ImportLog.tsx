import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useImportTransactions, useImportActions, type ImportJob, type ImportTransaction } from '../../api/hooks';
import { fmtDateTime, formatEUR } from '../../lib/format';
import { BankLogo } from '../BankLogo';
import { ConfirmDeleteButton } from '../ui/Confirm';
import { EmptyState, Loading } from '../ui/States';
import { TxPreviewTable } from '../ui/TxPreviewTable';

export function ImportLog({ imports }: { imports: ImportJob[] }) {
  const [expandedId, setExpandedId] = useState<number | null>(null);
  if (!imports.length) return <div className="text-text-3 text-[13px]">Noch keine Importe</div>;

  return (
    <div className="flex flex-col gap-2.5">
      {imports.map((l) => (
        <ImportLogRow key={l.id} entry={l} isExpanded={expandedId === l.id} onToggle={() => setExpandedId(expandedId === l.id ? null : l.id)} />
      ))}
    </div>
  );
}

function ImportLogRow({ entry, isExpanded, onToggle }: { entry: ImportJob; isExpanded: boolean; onToggle: () => void }) {
  const { data, isLoading } = useImportTransactions(isExpanded ? entry.id : null);
  const deleteImport = useImportActions().remove;

  return (
    <div className="bg-surface-2 rounded-xl">
      <div className="flex items-center">
        <button
          onClick={onToggle}
          className="flex-1 min-w-0 flex flex-wrap md:grid md:grid-cols-[auto_1fr_auto_auto_auto] gap-x-4 gap-y-1.5 items-center px-4 py-3 text-[13px] hover:bg-border/40 rounded-xl transition-colors text-left cursor-pointer"
        >
          <div className="shrink-0 text-text-3">{isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</div>
          <div className="flex items-center gap-2 min-w-0 flex-1 md:flex-none">
            {entry.bank && <BankLogo bank={entry.bank} size={18} />}
            <span className="text-text font-medium truncate">{entry.filename}</span>
            {entry.source && <span className="text-[11px] text-text-3 shrink-0 whitespace-nowrap" title="Automatisch hochgeladen">per Skript „{entry.source}“</span>}
          </div>
          <div className="text-text-3 text-[12px] shrink-0 basis-full md:basis-auto pl-[30px] md:pl-0 whitespace-nowrap">{fmtDateTime(entry.imported_at)}</div>
          <span className="inline-block px-2.5 py-1 rounded-lg text-[11px] font-medium bg-accent/8 text-accent shrink-0 ml-[30px] md:ml-0">
            +{entry.records_imported} neu
          </span>
          {(entry.records_skipped ?? 0) > 0 ? (
            <span className="inline-block px-2.5 py-1 rounded-lg text-[11px] font-medium bg-surface text-text-2 shrink-0" title="Schon vorhanden, nicht noch einmal importiert">
              {entry.records_skipped} schon vorhanden
            </span>
          ) : <span className="hidden md:block" />}
        </button>
        {(entry.records_imported ?? 0) > 0 && (
          <Link
            to="/transactions"
            search={{ import_id: String(entry.id) }}
            className="shrink-0 text-[12px] text-accent hover:underline px-2 whitespace-nowrap"
            title="Die Buchungen aus diesem Import anzeigen"
          >
            Buchungen
          </Link>
        )}
        <span className="shrink-0 mr-2">
          <ConfirmDeleteButton
            title="Import rückgängig machen"
            message={`Import rückgängig machen und ${entry.records_imported ?? 0} Buchungen löschen? Die Datei geht auch aus dem Archiv.`}
            onConfirm={() => deleteImport.mutateAsync(entry.id)}
          />
        </span>
      </div>

      {isExpanded && (
        <div className="border-t border-border bg-surface rounded-b-xl overflow-hidden">
          {isLoading ? (
            <Loading label="Lade Buchungen…" className="py-8" />
          ) : data && data.transactions.length > 0 ? (
            <ImportTransactionTable transactions={data.transactions} />
          ) : (
            <EmptyState title="Keine Buchungen gefunden" className="py-6" />
          )}
        </div>
      )}
    </div>
  );
}

function ImportTransactionTable({ transactions }: { transactions: ImportTransaction[] }) {
  const credits = transactions.filter(tx => tx.direction === 'credit');
  const debits = transactions.filter(tx => tx.direction === 'debit');
  const total = credits.reduce((s, tx) => s + tx.amount, 0) - debits.reduce((s, tx) => s + tx.amount, 0);

  return (
    <div>
      <div className="px-4 py-2.5 bg-surface-2/60 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-text-3">
        <span>{transactions.length} Buchungen</span>
        <span className="text-accent">{credits.length} Eingänge</span>
        <span className="text-exp-red">{debits.length} Ausgänge</span>
        <span className="ml-auto font-medium text-text-2">
          Saldo: <span className={total >= 0 ? 'text-accent' : 'text-exp-red'}>{formatEUR(total, { sign: true })}</span>
        </span>
      </div>
      <TxPreviewTable rows={transactions} showCategory className="max-h-[400px]" />
    </div>
  );
}
