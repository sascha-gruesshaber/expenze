import { fmtDate, formatEUR } from '../../lib/format';

export interface PreviewRow {
  bu_date: string | null;
  counterparty: string | null;
  description?: string | null;
  purpose?: string | null;
  amount: number | null;
  direction: string | null;
  category?: string | null;
  isDuplicate?: boolean;
}

/** Kurze Buchungsliste für Import-Vorschau, Import-Verlauf und Vorlagen-Test. */
export function TxPreviewTable({ rows, showCategory, className = 'max-h-[350px]' }: { rows: PreviewRow[]; showCategory?: boolean; className?: string }) {
  return (
    <div className={`overflow-auto ${className}`}>
      <table className="w-full min-w-[480px] text-[12px]">
        <thead className="sticky top-0 bg-surface-2">
          <tr className="text-text-3 text-left">
            <th className="px-3 py-2 font-medium">Datum</th>
            <th className="px-3 py-2 font-medium">Empfänger</th>
            <th className="px-3 py-2 font-medium">Beschreibung</th>
            {showCategory && <th className="px-3 py-2 font-medium">Kategorie</th>}
            <th className="px-3 py-2 font-medium text-right">Betrag</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border/50">
          {rows.map((tx, i) => {
            const text = tx.description || tx.purpose || '–';
            return (
              <tr key={i} className={tx.isDuplicate ? 'opacity-40 line-through' : 'hover:bg-surface-2/50'} title={tx.isDuplicate ? 'Schon vorhanden' : undefined}>
                <td className="px-3 py-1.5 text-text-3 whitespace-nowrap">{fmtDate(tx.bu_date)}</td>
                <td className="px-3 py-1.5 text-text font-medium truncate max-w-[160px]">{tx.counterparty || '–'}</td>
                <td className="px-3 py-1.5 text-text-3 truncate max-w-[220px]" title={text}>{text}</td>
                {showCategory && (
                  <td className="px-3 py-1.5">
                    {tx.category && <span className="inline-block px-2 py-0.5 rounded-md text-[10px] font-medium bg-surface-2 text-text-2">{tx.category}</span>}
                  </td>
                )}
                <td className={`px-3 py-1.5 text-right font-medium whitespace-nowrap tabular-nums ${tx.direction === 'credit' ? 'text-accent' : 'text-exp-red'}`}>
                  {formatEUR(tx.direction === 'credit' ? tx.amount : -(tx.amount ?? 0), { sign: true })}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
