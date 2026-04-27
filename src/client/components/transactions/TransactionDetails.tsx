import { fmt, fmtDate } from '../../lib/format';

export interface TransactionDetailsData {
  id?: number;
  account_number?: string | null;
  bu_date?: string | null;
  value_date?: string | null;
  type?: string | null;
  description?: string | null;
  counterparty?: string | null;
  amount?: number | null;
  direction?: string | null;
  category?: string | null;
  source_file?: string | null;
  counterparty_iban?: string | null;
  counterparty_bic?: string | null;
  purpose?: string | null;
  currency?: string | null;
  balance_after?: number | null;
  original_category?: string | null;
  bank_name?: string | null;
}

interface TransactionDetailsProps {
  transaction: TransactionDetailsData;
  compact?: boolean;
}

function Field({ label, value, mono = false }: { label: string; value: string | number | null | undefined; mono?: boolean }) {
  const display = value === null || value === undefined || value === '' ? '-' : String(value);
  return (
    <div className="min-w-0">
      <div className="text-[10px] uppercase tracking-wider text-text-3 font-semibold">{label}</div>
      <div className={`text-[12px] text-text-2 truncate ${mono ? 'font-mono' : ''}`} title={display}>
        {display}
      </div>
    </div>
  );
}

export function TransactionDetails({ transaction, compact = false }: TransactionDetailsProps) {
  const amount = transaction.amount ?? 0;
  const isCredit = transaction.direction === 'credit';
  const amountLabel = `${isCredit ? '+' : '-'} ${fmt(Math.abs(amount))}`;
  const directionLabel = transaction.direction === 'credit'
    ? 'Eingang'
    : transaction.direction === 'debit'
      ? 'Ausgang'
      : transaction.direction || '-';

  return (
    <div className={`rounded-lg border border-border bg-surface-2/40 ${compact ? 'p-2.5' : 'p-3'}`}>
      <div className="flex items-start justify-between gap-3 mb-2">
        <div className="min-w-0">
          <div className="text-[13px] font-medium text-text truncate" title={transaction.counterparty || undefined}>
            {transaction.counterparty || '-'}
          </div>
          <div className="text-[12px] text-text-3 truncate" title={transaction.description || undefined}>
            {transaction.description || '-'}
          </div>
        </div>
        <div className={`text-[13px] font-semibold whitespace-nowrap ${isCredit ? 'text-accent' : 'text-exp-red'}`}>
          {amountLabel}
        </div>
      </div>

      <div className={`grid gap-2 ${compact ? 'grid-cols-2 md:grid-cols-4' : 'grid-cols-2 sm:grid-cols-3'}`}>
        <Field label="Datum" value={fmtDate(transaction.bu_date)} />
        <Field label="Valuta" value={fmtDate(transaction.value_date)} />
        <Field label="Richtung" value={directionLabel} />
        <Field label="Typ" value={transaction.type} />
        <Field label="IBAN" value={transaction.counterparty_iban} mono />
        <Field label="BIC" value={transaction.counterparty_bic} mono />
        <Field label="Verwendungszweck" value={transaction.purpose} />
        <Field label="Originalkat." value={transaction.original_category} />
        <Field label="Währung" value={transaction.currency} />
        <Field label="Saldo" value={transaction.balance_after === null || transaction.balance_after === undefined ? null : fmt(transaction.balance_after)} />
        <Field label="Konto/Bank" value={transaction.bank_name || transaction.account_number} />
        <Field label="Kategorie" value={transaction.category} />
      </div>
    </div>
  );
}
