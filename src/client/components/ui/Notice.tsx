import type { ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react';

const TONES = {
  info: { cls: 'bg-exp-blue/6 border-exp-blue/20 text-text-2', icon: <Info size={14} className="text-exp-blue" /> },
  warn: { cls: 'bg-exp-amber/8 border-exp-amber/25 text-text-2', icon: <AlertTriangle size={14} className="text-exp-amber" /> },
  error: { cls: 'bg-exp-red/6 border-exp-red/20 text-exp-red', icon: <XCircle size={14} className="text-exp-red" /> },
  success: { cls: 'bg-accent/6 border-accent/20 text-text-2', icon: <CheckCircle2 size={14} className="text-accent" /> },
};

/** Hinweisbalken für Fehler, Warnungen und Infos. */
export function Notice({ tone = 'info', icon, action, className = '', children }: {
  tone?: keyof typeof TONES;
  icon?: ReactNode | false;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const t = TONES[tone];
  return (
    <div role={tone === 'error' ? 'alert' : undefined} className={`flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl border text-[12px] leading-snug ${t.cls} ${className}`}>
      {icon !== false && <span className="mt-px shrink-0">{icon ?? t.icon}</span>}
      <div className="flex-1 min-w-0">{children}</div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
