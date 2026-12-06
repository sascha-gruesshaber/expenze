import { useState } from 'react';
import { FolderPlus, Pencil, X } from 'lucide-react';
import {
  useUpdateAccountGroup, useDeleteAccountGroup, useRemoveAccountFromGroup,
  type Account, type AccountGroup, type AccountGroupMember,
} from '../../api/hooks';
import { TYPE_LABELS } from '../../lib/zones';
import { BankLogo } from '../BankLogo';
import { Card } from '../ui/Card';
import { IconButton } from '../ui/Button';
import { AccountEditDialog } from './AccountEditDialog';
import { GroupEditDialog } from './GroupEditDialog';
import { CardActions, HiddenNotice } from './cardParts';

const bookings = (n: number) => `${n.toLocaleString('de-DE')} ${n === 1 ? 'Buchung' : 'Buchungen'}`;

function GroupMemberRow({ member, groupId, groups, allAccounts }: {
  member: AccountGroupMember;
  groupId: number;
  groups: AccountGroup[];
  allAccounts: Account[];
}) {
  const removeFromGroup = useRemoveAccountFromGroup();
  const [showEdit, setShowEdit] = useState(false);
  const account = allAccounts.find(a => a.id === member.id);
  const reveal = 'md:opacity-0 md:group-hover/row:opacity-100 md:focus-visible:opacity-100';

  return (
    <>
      <div className="flex items-center gap-3 px-3 py-2.5 rounded-lg bg-surface-2 group/row">
        <BankLogo bank={member.bank} size={28} />
        <div className="min-w-0 flex-1">
          <div className="text-[11px] text-text-3 uppercase tracking-wide font-medium leading-tight">{member.bank}</div>
          <div className="text-[13px] font-semibold text-text break-words md:truncate leading-tight">{member.name}</div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <span className="text-[11px] text-text-3 mr-1">{bookings(member.transaction_count)}</span>
          {account && <IconButton tone="accent" title="Konto bearbeiten" className={reveal} onClick={() => setShowEdit(true)}><Pencil size={13} /></IconButton>}
          <IconButton tone="danger" title="Aus Gruppe entfernen" className={reveal} onClick={() => removeFromGroup.mutate({ groupId, accountId: member.id })}>
            <X size={14} />
          </IconButton>
        </div>
      </div>
      {showEdit && account && <AccountEditDialog account={account} groups={groups} onClose={() => setShowEdit(false)} />}
    </>
  );
}

export function GroupCard({ group, groups, allAccounts }: { group: AccountGroup; groups: AccountGroup[]; allAccounts: Account[] }) {
  const updateGroup = useUpdateAccountGroup();
  const deleteGroup = useDeleteAccountGroup();
  const [showEdit, setShowEdit] = useState(false);

  return (
    <>
      <Card className={`border border-border transition-shadow ${group.is_active ? 'hover:shadow-card-hover' : 'opacity-60'}`}>
        <div className="flex items-start justify-between gap-3 mb-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${group.is_active ? 'bg-accent/8' : 'bg-surface-2'}`}>
              <FolderPlus size={20} className={group.is_active ? 'text-accent' : 'text-text-3'} />
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-text-3 uppercase tracking-wide">{TYPE_LABELS[group.account_type] || 'Kontogruppe'}</div>
              <div className="font-heading font-semibold text-[15px] text-text">{group.name}</div>
            </div>
          </div>
          <CardActions
            what="Gruppe"
            active={group.is_active}
            onEdit={() => setShowEdit(true)}
            onToggleActive={() => updateGroup.mutate({ id: group.id, is_active: !group.is_active })}
            deleteMessage="Gruppe löschen? Konten und Buchungen bleiben erhalten."
            onDelete={() => deleteGroup.mutateAsync(group.id)}
          />
        </div>

        {!group.is_active && <HiddenNotice />}

        <div className="text-[12px] text-text-3 font-medium mb-2">
          {group.accounts.length} Konten · {bookings(group.transaction_count)}
        </div>
        <div className="space-y-2">
          {group.accounts.map(a => (
            <GroupMemberRow key={a.id} member={a} groupId={group.id} groups={groups} allAccounts={allAccounts} />
          ))}
          {group.accounts.length === 0 && <div className="text-[12px] text-text-3 text-center py-2">Keine Konten zugewiesen</div>}
        </div>
      </Card>

      {showEdit && <GroupEditDialog group={group} onClose={() => setShowEdit(false)} />}
    </>
  );
}
