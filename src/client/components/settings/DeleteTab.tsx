import { Trash2 } from 'lucide-react';
import { useDeleteUserAccount, useResetData } from '../../api/hooks';
import { useToast } from '../layout/Toast';
import { ConfirmButton } from '../ui/Confirm';

type ResetKind = 'transactions' | 'accounts' | 'templates';

const RESETS: { kind: ResetKind; title: string; text: string; done: string }[] = [
  { kind: 'transactions', title: 'Alle Buchungen löschen', text: 'Löscht alle Buchungen, den Import-Verlauf und das Archiv der Auszüge. Konten, Kategorien und Vorlagen bleiben.', done: 'Alle Buchungen gelöscht' },
  { kind: 'accounts', title: 'Alle Konten löschen', text: 'Löscht alle Konten, Kontogruppen, ihre Buchungen und das Archiv der Auszüge. Kategorien und Vorlagen bleiben.', done: 'Alle Konten gelöscht' },
  { kind: 'templates', title: 'Eigene Vorlagen löschen', text: 'Löscht alle CSV-Vorlagen, eigene und von der KI. Die eingebauten Formate (MT940, CAMT.052) bleiben.', done: 'Eigene Vorlagen gelöscht' },
];

function DeleteAction({ title, text, onConfirm }: { title: string; text: string; onConfirm: () => Promise<unknown> }) {
  return (
    <div className="bg-surface border border-exp-red/20 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center gap-4">
      <div className="flex-1 min-w-0">
        <p className="text-[13px] text-text font-medium mb-1">{title}</p>
        <p className="text-[13px] text-text-2 leading-relaxed">{text}</p>
      </div>
      <ConfirmButton
        message={<><strong className="text-text">{title}?</strong> {text}</>}
        confirmLabel={title}
        onConfirm={onConfirm}
        className="inline-flex items-center gap-2 px-3.5 py-2 text-[13px] font-medium rounded-lg border border-exp-red/30 text-exp-red hover:bg-exp-red/8 transition-colors cursor-pointer whitespace-nowrap"
      >
        <Trash2 size={14} /> {title}
      </ConfirmButton>
    </div>
  );
}

export function DeleteTab() {
  const { toast, toastError } = useToast();
  const reset = useResetData();
  const deleteAccount = useDeleteUserAccount();

  const fail = (err: unknown) => { toastError(err, 'Löschen fehlgeschlagen'); throw err; };

  return (
    <div className="space-y-4">
      {RESETS.map(r => (
        <DeleteAction
          key={r.kind}
          title={r.title}
          text={r.text}
          onConfirm={() => reset.mutateAsync(r.kind).then(() => toast(r.done), fail)}
        />
      ))}
      <DeleteAction
        title="Benutzerkonto löschen"
        text="Löscht dein Benutzerkonto mit allen Konten, Buchungen, Kategorien und Regeln. Das lässt sich nicht rückgängig machen."
        onConfirm={() => deleteAccount.mutateAsync().then(() => { window.location.href = '/login'; }, fail)}
      />
    </div>
  );
}
