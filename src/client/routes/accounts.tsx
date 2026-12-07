import { createFileRoute } from '@tanstack/react-router';
import { useState } from 'react';
import { FolderPlus, Landmark, Plus, X } from 'lucide-react';
import { useAccounts, useAccountGroups, useCreateAccountGroup, useAccountCandidates } from '../api/hooks';
import { AccountCard } from '../components/accounts/AccountCard';
import { GroupCard } from '../components/accounts/GroupCard';
import { CandidateList } from '../components/accounts/CandidateList';
import { NewAccountDialog, type NewAccountPreset } from '../components/accounts/NewAccountDialog';
import { Button, IconButton } from '../components/ui/Button';
import { SectionLabel } from '../components/ui/Card';
import { EmptyState, Loading } from '../components/ui/States';
import { inputCls } from '../components/ui/Field';

export const Route = createFileRoute('/accounts')({
  component: AccountsPage,
});

const GRID = 'grid grid-cols-1 lg:grid-cols-2 gap-4';

function AccountsPage() {
  const { data: accounts = [], isLoading } = useAccounts();
  const { data: groups = [] } = useAccountGroups();
  const createGroup = useCreateAccountGroup();
  const [newGroupName, setNewGroupName] = useState('');
  const [showNewGroup, setShowNewGroup] = useState(false);
  const { data: candidates } = useAccountCandidates();
  // undefined = Dialog zu, sonst Vorbelegung (leer = von Hand)
  const [newAccount, setNewAccount] = useState<NewAccountPreset | undefined>();

  const ungroupedActive = accounts.filter(a => a.is_active !== false && !a.group_id);
  const ungroupedInactive = accounts.filter(a => a.is_active === false && !a.group_id);
  const activeGroups = groups.filter(g => g.is_active);
  const inactiveGroups = groups.filter(g => !g.is_active);

  const handleCreateGroup = () => {
    if (!newGroupName.trim()) return;
    createGroup.mutate({ name: newGroupName.trim() }, {
      onSuccess: () => { setNewGroupName(''); setShowNewGroup(false); },
    });
  };

  const newAccountButton = (
    <Button icon={<Plus size={16} />} short="Konto anlegen" onClick={() => setNewAccount({})}>Konto ohne Auszüge anlegen</Button>
  );

  let content;
  if (isLoading) {
    content = <Loading />;
  } else if (accounts.length === 0 && groups.length === 0) {
    content = (
      <div className="bg-surface rounded-2xl shadow-card">
        <EmptyState
          icon={<Landmark size={40} />}
          title="Noch keine Konten"
          text="Konten entstehen beim ersten Import. Tagesgeld, Depot und andere Konten ohne Auszüge legst du hier selbst an."
          action={newAccountButton}
        />
      </div>
    );
  } else {
    content = (
      <div className="space-y-6">
        {activeGroups.length > 0 && (
          <div>
            <SectionLabel>Kontogruppen</SectionLabel>
            <div className={GRID}>
              {activeGroups.map(group => <GroupCard key={group.id} group={group} groups={groups} allAccounts={accounts} />)}
            </div>
          </div>
        )}

        <CandidateList items={candidates?.items ?? []} ignored={candidates?.ignored ?? []} accounts={accounts} onCreate={setNewAccount} />

        <div className="flex flex-wrap items-center gap-2">
          {newAccountButton}
          {showNewGroup ? (
            <div className="flex items-center gap-2 max-sm:w-full">
              <input
                autoFocus
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleCreateGroup()}
                placeholder="Gruppenname…"
                aria-label="Name der neuen Gruppe"
                className={`${inputCls} w-48 max-sm:flex-1 max-sm:min-w-0`}
              />
              <Button onClick={handleCreateGroup} disabled={!newGroupName.trim()} busy={createGroup.isPending}>Erstellen</Button>
              <IconButton title="Abbrechen" onClick={() => { setShowNewGroup(false); setNewGroupName(''); }}><X size={16} /></IconButton>
            </div>
          ) : (
            <Button variant="secondary" icon={<FolderPlus size={16} />} short="Gruppe" onClick={() => setShowNewGroup(true)}>Neue Gruppe erstellen</Button>
          )}
        </div>

        {ungroupedActive.length > 0 && (
          <div>
            <SectionLabel>{groups.length > 0 ? 'Nicht gruppierte Konten' : 'Konten'}</SectionLabel>
            <div className={GRID}>
              {ungroupedActive.map(account => <AccountCard key={account.id} account={account} groups={groups} />)}
            </div>
          </div>
        )}

        {(inactiveGroups.length > 0 || ungroupedInactive.length > 0) && (
          <div>
            <SectionLabel>Ausgeblendet</SectionLabel>
            <div className={GRID}>
              {inactiveGroups.map(group => <GroupCard key={group.id} group={group} groups={groups} allAccounts={accounts} />)}
              {ungroupedInactive.map(account => <AccountCard key={account.id} account={account} groups={groups} />)}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div>
      {newAccount && <NewAccountDialog preset={newAccount} onClose={() => setNewAccount(undefined)} />}
      {content}
    </div>
  );
}
