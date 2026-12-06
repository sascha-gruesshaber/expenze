import { useState } from 'react';
import { useUpdateAccount, useDeleteAccount, type Account, type AccountGroup } from '../../api/hooks';
import { TYPE_LABELS, ZONE_LABELS, zoneOf } from '../../lib/zones';
import { formatEUR, fmtDate } from '../../lib/format';
import { BankLogo } from '../BankLogo';
import { Card } from '../ui/Card';
import { AccountEditDialog } from './AccountEditDialog';
import { CardActions, HiddenNotice, InfoRow } from './cardParts';

export function AccountCard({ account, groups }: { account: Account; groups: AccountGroup[] }) {
  const updateAccount = useUpdateAccount();
  const deleteAccount = useDeleteAccount();
  const [showEdit, setShowEdit] = useState(false);
  const bookings = account.is_virtual ? account.linked_count : account.transaction_count;
  const mono = (v: string) => <span className="font-mono text-[12px]">{v}</span>;

  return (
    <>
      <Card className={`border border-border transition-shadow ${account.is_active ? 'hover:shadow-card-hover' : 'opacity-60'}`}>
        <div className="flex items-start justify-between gap-3 mb-4">
          <div className="flex items-center gap-3 min-w-0">
            <BankLogo bank={account.bank} />
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-text-3 uppercase tracking-wide truncate">{account.bank}</div>
              <div className="font-heading font-semibold text-[15px] text-text flex flex-wrap items-center gap-x-2">
                {account.name}
                {account.is_virtual && (
                  <span className="px-1.5 py-0.5 rounded-md bg-exp-blue/10 text-exp-blue text-[10px] font-semibold uppercase tracking-wide" title="Ohne Auszüge: Buchungen kommen von deinen anderen Konten">
                    Ohne Auszüge
                  </span>
                )}
              </div>
            </div>
          </div>
          <CardActions
            what="Konto"
            active={account.is_active}
            onEdit={() => setShowEdit(true)}
            onToggleActive={() => updateAccount.mutate({ id: account.id, is_active: !account.is_active })}
            deleteMessage={account.is_virtual
              ? `Konto löschen? Die ${account.linked_count} zugeordneten Buchungen bleiben, zählen aber nirgends mit, bis du sie neu zuordnest.`
              : `Konto und ${account.transaction_count} Buchungen löschen?`}
            onDelete={() => deleteAccount.mutateAsync(account.id)}
          />
        </div>

        {!account.is_active && <HiddenNotice />}

        <div className="space-y-2 text-[13px]">
          <InfoRow label="Typ">
            <span className="font-medium">{TYPE_LABELS[account.account_type] || account.account_type}</span>
            <span className="text-text-3"> · {ZONE_LABELS[zoneOf(account.account_type)]}</span>
          </InfoRow>
          {account.balance != null ? (
            <InfoRow label={`Stand${account.balance_date ? ` am ${fmtDate(account.balance_date)}` : ''}`}>
              <span className="font-semibold tabular-nums">{formatEUR(account.balance)}</span>
            </InfoRow>
          ) : account.is_virtual && (
            <InfoRow label="Stand">
              <button onClick={() => setShowEdit(true)} className="text-accent hover:underline">Stand eintragen</button>
            </InfoRow>
          )}
          {account.holder && <InfoRow label="Inhaber">{account.holder}</InfoRow>}
          {account.iban && <InfoRow label="IBAN">{mono(account.iban)}</InfoRow>}
          {account.bic && <InfoRow label="BIC">{mono(account.bic)}</InfoRow>}
          {account.account_number && <InfoRow label="Kontonummer">{mono(account.account_number)}</InfoRow>}
          {account.currency && account.currency !== 'EUR' && <InfoRow label="Währung">{account.currency}</InfoRow>}
          <InfoRow label={account.is_virtual ? 'Zugeordnete Buchungen' : 'Buchungen'}>
            <span className="font-medium">{bookings.toLocaleString('de-DE')}</span>
          </InfoRow>
          {account.notes && <div className="pt-1 border-t border-border text-text-3 text-[11px]">{account.notes}</div>}
        </div>
      </Card>

      {showEdit && <AccountEditDialog account={account} groups={groups} onClose={() => setShowEdit(false)} />}
    </>
  );
}
