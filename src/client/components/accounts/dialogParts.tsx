import { useEffect, useRef } from 'react';

/** Abgedunkelter Hintergrund mit zentriertem Dialog; Esc und Klick daneben schließen. */
export function DialogBackdrop({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  const backdropRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      ref={backdropRef}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 backdrop-blur-xs"
      onMouseDown={(e) => { if (e.target === backdropRef.current) onClose(); }}
    >
      <div
        className="bg-surface rounded-2xl shadow-xl border border-border w-full max-w-md mx-4 animate-dropdown"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
}

export function FieldLabel({ children }: { children: React.ReactNode }) {
  return <label className="block text-[11px] font-semibold text-text-3 uppercase tracking-wide mb-1.5">{children}</label>;
}

export function FieldInput({ value, onChange, placeholder, type = 'text', autoFocus }: {
  value: string; onChange: (v: string) => void; placeholder?: string; type?: string; autoFocus?: boolean;
}) {
  return (
    <input
      type={type}
      autoFocus={autoFocus}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className="w-full px-3 py-2 rounded-xl bg-surface-2 border border-border text-[13px] text-text outline-hidden focus:border-accent transition-colors"
    />
  );
}

export function FieldSelect({ value, onChange, options }: { value: string; onChange: (v: string) => void; options: { value: string; label: string }[] }) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="w-full px-3 py-2 rounded-xl bg-surface-2 border border-border text-[13px] text-text outline-hidden focus:border-accent cursor-pointer transition-colors"
    >
      {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

export function FieldHint({ children }: { children: React.ReactNode }) {
  return <div className="text-[11px] text-text-3 mt-1.5 leading-snug">{children}</div>;
}

/** Kommagetrennte Eingabe ↔ Liste */
export const splitList = (s: string) => s.split(/[,;\n]/).map(x => x.trim()).filter(Boolean);
