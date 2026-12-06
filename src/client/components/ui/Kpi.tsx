import type { ReactNode } from 'react';

const TONES = {
  neutral: { text: 'text-text', icon: 'bg-surface-2 text-text-3' },
  green: { text: 'text-accent', icon: 'bg-accent/8 text-accent' },
  red: { text: 'text-exp-red', icon: 'bg-exp-red/8 text-exp-red' },
  blue: { text: 'text-exp-blue', icon: 'bg-exp-blue/8 text-exp-blue' },
  amber: { text: 'text-exp-amber', icon: 'bg-exp-amber/8 text-exp-amber' },
  purple: { text: 'text-exp-purple', icon: 'bg-exp-purple/8 text-exp-purple' },
};
export type KpiTone = keyof typeof TONES;

/** Kennzahl-Kachel: Bezeichnung, großer Wert, optional Unterzeile und Zusatz oben rechts (z. B. Trend). */
export function Kpi({ label, value, sub, icon, tone = 'neutral', badge, className = '' }: {
  label: ReactNode;
  value: ReactNode;
  sub?: ReactNode;
  icon?: ReactNode;
  tone?: KpiTone;
  badge?: ReactNode;
  className?: string;
}) {
  const t = TONES[tone];
  return (
    <div className={`bg-surface rounded-2xl shadow-card p-4 md:p-5 min-w-0 ${className}`}>
      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-2 min-w-0">
          {icon && <span className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${t.icon}`}>{icon}</span>}
          <span className="text-[11px] font-semibold text-text-3 uppercase tracking-wider truncate">{label}</span>
        </div>
        {badge}
      </div>
      <div className={`text-[22px] font-heading font-bold tracking-tight tabular-nums ${t.text}`}>{value}</div>
      {sub && <div className="text-[12px] text-text-3 mt-0.5">{sub}</div>}
    </div>
  );
}
