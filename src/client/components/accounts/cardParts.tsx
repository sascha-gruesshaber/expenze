import type { ReactNode } from 'react';
import { Eye, EyeOff, Pencil } from 'lucide-react';
import { IconButton } from '../ui/Button';
import { ConfirmDeleteButton } from '../ui/Confirm';
import { Notice } from '../ui/Notice';

/** Icon-Leiste einer Konto- oder Gruppenkarte: Bearbeiten, Aus-/Einblenden, Löschen mit Rückfrage. */
export function CardActions({ what, active, onEdit, onToggleActive, deleteMessage, onDelete }: {
  what: 'Konto' | 'Gruppe';
  active: boolean;
  onEdit: () => void;
  onToggleActive: () => void;
  deleteMessage: ReactNode;
  onDelete: () => unknown;
}) {
  return (
    <div className="flex items-center gap-1 shrink-0">
      <IconButton tone="accent" title={`${what} bearbeiten`} onClick={onEdit}><Pencil size={14} /></IconButton>
      <IconButton
        tone="warn"
        title={active ? `${what} ausblenden` : `${what} einblenden`}
        onClick={onToggleActive}
        className={active ? '' : 'text-exp-amber bg-exp-amber/8'}
      >
        {active ? <EyeOff size={14} /> : <Eye size={14} />}
      </IconButton>
      <ConfirmDeleteButton title={`${what} löschen`} message={deleteMessage} onConfirm={onDelete} />
    </div>
  );
}

export function HiddenNotice() {
  return <Notice tone="warn" className="mb-3">Ausgeblendet: zählt in keiner Auswertung.</Notice>;
}

/** Zeile „Bezeichnung … Wert“ auf einer Kontokarte */
export function InfoRow({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-3">
      <span className="text-text-3">{label}</span>
      <span className="text-text text-right min-w-0 break-words">{children}</span>
    </div>
  );
}

/** Hinweis zum Kontostand, gleich im Anlegen- und im Bearbeiten-Dialog */
export function BalanceHint({ accountType }: { accountType: string }) {
  return (
    <>
      Ein Stand an einem Tag genügt, den Rest rechnet expenze aus den Buchungen.
      {accountType === 'investment' && ' Kursänderungen fehlen darin: Trag ab und zu den Depotwert ein.'}
    </>
  );
}
