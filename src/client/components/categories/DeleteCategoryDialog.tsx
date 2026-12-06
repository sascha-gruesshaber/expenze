import { useState } from 'react';
import { useDeleteCategory, type CategoryOverview } from '../../api/hooks';
import { useToast } from '../layout/Toast';
import { Modal, ModalBody, ModalFooter, ModalHeader } from '../ui/Modal';
import { Field, FieldSelect } from '../ui/Field';
import { Button } from '../ui/Button';

export function DeleteCategoryDialog({ category, allCategories, onClose }: {
  category: CategoryOverview;
  allCategories: CategoryOverview[];
  onClose: () => void;
}) {
  const replacementOptions = allCategories.filter(c => c.category !== category.category);
  const [replacement, setReplacement] = useState('Sonstiges');
  const deleteCategory = useDeleteCategory();
  const { toast, toastError } = useToast();
  const n = category.tx_count;

  const handleDelete = () => deleteCategory.mutate(
    { id: category.category_id, replacement_category: replacement },
    {
      onSuccess: (data) => {
        toast(`Kategorie gelöscht, ${data.reassigned_transactions} Buchungen verschoben`);
        onClose();
      },
      onError: (err) => toastError(err),
    },
  );

  return (
    <Modal onClose={onClose}>
      <ModalHeader title="Kategorie löschen" onClose={onClose} />
      <ModalBody className="space-y-4">
        <p className="text-[13px] text-text-2">
          „<span className="font-semibold text-text">{category.category}</span>“ wird gelöscht.
          {n > 0 && <> {n === 1 ? 'Die Buchung' : `Die ${n} Buchungen`} und zugehörige Regeln wandern in die Ersatzkategorie.</>}
        </p>
        <Field label="Ersatzkategorie">
          <FieldSelect value={replacement} onChange={setReplacement} options={replacementOptions.map(c => ({ value: c.category, label: c.category }))} />
        </Field>
      </ModalBody>
      <ModalFooter>
        <Button variant="ghost" onClick={onClose}>Abbrechen</Button>
        <Button variant="danger" onClick={handleDelete} busy={deleteCategory.isPending}>Löschen</Button>
      </ModalFooter>
    </Modal>
  );
}
