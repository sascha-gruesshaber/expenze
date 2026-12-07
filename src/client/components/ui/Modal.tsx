import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';

const SIZES = { sm: 'max-w-sm', md: 'max-w-md', lg: 'max-w-2xl', xl: 'max-w-[760px]' };

const FOCUSABLE = 'button, input, textarea, select, a[href], [tabindex]:not([tabindex="-1"])';
/** Id der Überschrift, damit der Dialog nach ihr benannt ist */
const TitleId = createContext<string | undefined>(undefined);

/**
 * Dialog über abgedunkeltem Hintergrund: am Handy ein Sheet von unten, sonst zentriert. Esc und Klick daneben
 * rufen `onClose`. Der Fokus geht in den Dialog, Tab bleibt darin, beim Schließen geht er zurück zum Auslöser.
 */
export function Modal({ onClose, size = 'md', label, className = '', children }: {
  onClose: () => void;
  size?: keyof typeof SIZES;
  /** Name des Dialogs für Screenreader, wenn kein ModalHeader benutzt wird */
  label?: string;
  className?: string;
  children: ReactNode;
}) {
  const backdrop = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const titleId = useId();
  // Beim Rendern gemerkt: Ein Feld mit autoFocus hat den Fokus schon, bevor Effekte laufen
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    if (!dialog.current?.contains(document.activeElement)) dialog.current?.focus();
    return () => opener?.focus?.();
  }, [opener]);

  function keepFocus(e: React.KeyboardEvent) {
    const el = dialog.current;
    // Liegt der Fokus in einer Rückfrage darüber (Portal), kümmert die sich selbst
    if (e.key !== 'Tab' || e.defaultPrevented || !el || !el.contains(document.activeElement)) return;
    const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((f) => !f.hasAttribute('disabled') && f.offsetParent !== null);
    if (!items.length) { e.preventDefault(); return; }
    const first = items[0], last = items[items.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === el)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close.current(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div
      ref={backdrop}
      className="fixed inset-0 z-60 flex items-end sm:items-center justify-center bg-black/45 sm:p-3 animate-fade-in"
      onMouseDown={(e) => { if (e.target === backdrop.current) onClose(); }}
    >
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        aria-labelledby={label ? undefined : titleId}
        tabIndex={-1}
        onKeyDown={keepFocus}
        className={`outline-hidden bg-surface rounded-t-3xl sm:rounded-2xl shadow-xl border border-border max-sm:border-b-0 w-full max-h-[88dvh] sm:max-h-[85dvh] flex flex-col max-sm:pb-[env(safe-area-inset-bottom)] max-sm:max-w-none max-sm:animate-sheet-up sm:animate-pop ${SIZES[size]} ${className}`}
      >
        {/* Griff: zeigt am Handy, dass das Sheet nach unten weggeht */}
        <div className="sm:hidden w-10 h-1 rounded-full bg-border-2 mx-auto mt-2.5 shrink-0" aria-hidden="true" />
        <TitleId.Provider value={titleId}>{children}</TitleId.Provider>
      </div>
    </div>
  );
}

export function ModalHeader({ title, onClose, children }: { title: ReactNode; onClose?: () => void; children?: ReactNode }) {
  const titleId = useContext(TitleId);
  return (
    <div className="flex items-start justify-between gap-3 px-5 pt-4 pb-3 border-b border-border shrink-0">
      <div className="min-w-0">
        <h2 id={titleId} className="font-heading font-semibold text-[15px] text-text">{title}</h2>
        {children}
      </div>
      {onClose && (
        <button onClick={onClose} aria-label="Schließen" className="p-1 -mr-1 rounded-lg text-text-3 hover:text-text hover:bg-surface-2 transition-colors">
          <X size={16} />
        </button>
      )}
    </div>
  );
}

export function ModalBody({ className = '', children }: { className?: string; children: ReactNode }) {
  return <div className={`px-5 py-4 overflow-y-auto min-h-0 ${className}`}>{children}</div>;
}

/** Dialog-Fuß: links optional etwas, rechts Abbrechen und die Hauptaktion. */
export function ModalFooter({ children, left }: { children: ReactNode; left?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2 px-5 py-3 border-t border-border shrink-0">
      <div className="min-w-0">{left}</div>
      <div className="flex items-center gap-2">{children}</div>
    </div>
  );
}
