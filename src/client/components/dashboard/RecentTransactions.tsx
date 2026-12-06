import { ArrowUpRight, ArrowDownLeft } from 'lucide-react';
import { formatEUR, fmtDate } from '../../lib/format';
import type { Transaction } from '../../api/hooks';
import { EmptyState } from '../ui/States';

export function RecentTransactions({ transactions }: { transactions: Transaction[] }) {
  if (!transactions.length) return <EmptyState title="Noch keine Buchungen" className="py-10" />;

  return (
    <div className="flex flex-col">
      {transactions.slice(0, 8).map((tx) => {
        const isCredit = tx.direction === 'credit';
        const isTransfer = !!Number(tx.is_transfer);
        return (
          <div key={tx.id} className="flex items-center gap-3 py-3 border-b border-border/60 last:border-0">
            <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${isCredit ? 'bg-accent/8 text-accent' : 'bg-exp-red/8 text-exp-red'}`}>
              {isCredit ? <ArrowDownLeft size={15} /> : <ArrowUpRight size={15} />}
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-[13px] text-text font-medium truncate">{tx.counterparty || tx.description || 'Unbekannt'}</div>
              <div className="text-[11px] text-text-3 flex items-center gap-1.5">
                <span>{fmtDate(tx.bu_date)}</span>
                {(isTransfer || tx.category) && <><span className="text-border-2">·</span><span>{isTransfer ? 'Umbuchung' : tx.category}</span></>}
              </div>
            </div>
            <div className={`text-[13px] font-semibold tabular-nums ${isCredit ? 'text-accent' : 'text-exp-red'}`}>
              {formatEUR(isCredit ? tx.amount : -(tx.amount ?? 0), { sign: true })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
