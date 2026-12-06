import type { ReactNode } from 'react';

/** Weiße Karte; mit `title` als Kopfzeile, `right` steht rechts daneben (Untertitel, Knöpfe). */
export function Card({ title, right, className = '', bodyClassName = '', children }: {
  title?: ReactNode;
  right?: ReactNode;
  className?: string;
  bodyClassName?: string;
  children: ReactNode;
}) {
  return (
    <section className={`bg-surface rounded-2xl shadow-card p-4 md:p-6 flex flex-col min-w-0 ${className}`}>
      {title && (
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 mb-4">
          <h2 className="font-heading font-semibold text-[15px] text-text">{title}</h2>
          {right && <div className="text-[12px] text-text-3">{right}</div>}
        </div>
      )}
      <div className={`flex-1 min-w-0 flex flex-col ${bodyClassName}`}>{children}</div>
    </section>
  );
}

/** Kleine Abschnittsüberschrift in Großbuchstaben */
export function SectionLabel({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <h3 className={`text-[11px] font-semibold text-text-3 uppercase tracking-wider mb-3 ${className}`}>{children}</h3>;
}

/** Umrandeter Abschnitt mit Überschrift, z. B. in den Einstellungen */
export function Section({ title, right, className = '', children }: { title: ReactNode; right?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section className={`bg-surface border border-border rounded-xl p-5 ${className}`}>
      <div className="flex items-center justify-between gap-3 mb-3">
        <h2 className="text-[13px] font-semibold text-text-2 uppercase tracking-wider">{title}</h2>
        {right}
      </div>
      {children}
    </section>
  );
}
