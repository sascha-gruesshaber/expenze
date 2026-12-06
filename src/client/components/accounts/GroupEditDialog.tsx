import { useState } from 'react';
import { FolderPlus } from 'lucide-react';
import { useUpdateAccountGroup, type AccountGroup } from '../../api/hooks';
import { TYPE_OPTIONS } from '../../lib/zones';
import { Modal, ModalBody, ModalFooter, ModalHeader } from '../ui/Modal';
import { Field, FieldInput, FieldSelect } from '../ui/Field';
import { Button } from '../ui/Button';

export function GroupEditDialog({ group, onClose }: { group: AccountGroup; onClose: () => void }) {
  const updateGroup = useUpdateAccountGroup();
  const [name, setName] = useState(group.name);
  const [accountType, setAccountType] = useState(group.account_type);
  const hasChanges = name !== group.name || accountType !== group.account_type;

  const handleSave = () => {
    const data: { id: number; name?: string; account_type?: string } = { id: group.id };
    if (name.trim() && name !== group.name) data.name = name.trim();
    if (accountType !== group.account_type) data.account_type = accountType;
    if (Object.keys(data).length > 1) updateGroup.mutate(data);
    onClose();
  };

  return (
    <Modal onClose={onClose}>
      <ModalHeader title={<span className="flex items-center gap-2"><FolderPlus size={16} className="text-accent" />{group.name}</span>} onClose={onClose} />
      <ModalBody className="space-y-4">
        <Field label="Gruppenname"><FieldInput value={name} onChange={setName} placeholder="z. B. OLB-Konten" /></Field>
        <Field label="Kontotyp" hint={`Gilt für alle ${group.accounts.length} Konten der Gruppe.`}>
          <FieldSelect value={accountType} onChange={setAccountType} options={TYPE_OPTIONS} />
        </Field>
      </ModalBody>
      <ModalFooter>
        <Button variant="ghost" onClick={onClose}>Abbrechen</Button>
        <Button onClick={handleSave} disabled={!name.trim() || !hasChanges}>Speichern</Button>
      </ModalFooter>
    </Modal>
  );
}
