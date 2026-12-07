import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

const SIZES = { sm: 'max-w-sm', md: 'max-w-md', lg: 'max-w-2xl', xl: 'max-w-[760px]' };

/** Dialog über abgedunkeltem Hintergrund: am Handy ein Sheet von unten, sonst zentriert. Esc und Klick daneben rufen `onClose`. */
export function Modal({ onClose, size = 'md', label, className = '', children }: {
  onClose: () => void;
  size?: keyof typeof SIZES;
  /** Name des Dialogs für Screenreader, wenn kein ModalHeader benutzt wird */
  label?: string;
  className?: string;
  children: ReactNode;
}) {
  const backdrop = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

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
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className={`bg-surface rounded-t-3xl sm:rounded-2xl shadow-xl border border-border max-sm:border-b-0 w-full max-h-[88dvh] sm:max-h-[85dvh] flex flex-col max-sm:pb-[env(safe-area-inset-bottom)] max-sm:max-w-none max-sm:animate-sheet-up sm:animate-pop ${SIZES[size]} ${className}`}
      >
        {/* Griff: zeigt am Handy, dass das Sheet nach unten weggeht */}
        <div className="sm:hidden w-10 h-1 rounded-full bg-border-2 mx-auto mt-2.5 shrink-0" aria-hidden="true" />
        {children}
      </div>
    </div>
  );
}

export function ModalHeader({ title, onClose, children }: { title: ReactNode; onClose?: () => void; children?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 px-5 pt-4 pb-3 border-b border-border shrink-0">
      <div className="min-w-0">
        <h2 className="font-heading font-semibold text-[15px] text-text">{title}</h2>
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
