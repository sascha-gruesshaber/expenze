import type { ReactNode } from 'react';
import { Loader2 } from 'lucide-react';

/** Leerer Zustand: optional Icon, Titel, Text und Aktion, zentriert. */
export function EmptyState({ icon, title, text, action, className = 'py-12' }: {
  icon?: ReactNode;
  title: ReactNode;
  text?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex flex-col items-center justify-center text-center gap-1.5 px-4 ${className}`}>
      {icon && <div className="text-text-3 mb-1.5">{icon}</div>}
      <div className="text-[13px] font-medium text-text-2">{title}</div>
      {text && <div className="text-[12px] text-text-3 max-w-md">{text}</div>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

/** Ladezustand mit Spinner; `inline` für Text in einer Zeile. */
export function Loading({ label = 'Lade…', className = 'py-12', inline }: { label?: ReactNode; className?: string; inline?: boolean }) {
  if (inline) {
    return <span className={`inline-flex items-center gap-1.5 text-text-3 ${className}`}><Loader2 size={13} className="animate-spin" />{label}</span>;
  }
  return (
    <div className={`flex items-center justify-center gap-2 text-[13px] text-text-3 ${className}`}>
      <Loader2 size={16} className="animate-spin" />
      {label}
    </div>
  );
}
