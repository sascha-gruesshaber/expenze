import type { ReactNode } from 'react';
import { TrendingUp, TrendingDown, Minus } from 'lucide-react';
import { formatEUR, formatPct } from '../../lib/format';
import { Kpi, type KpiTone } from '../ui/Kpi';

/** Kennzahl mit Veränderung zum Vorzeitraum. */
export function TrendStatCard({ label, sub, value, previousValue, tone, icon, risingIsBad = false }: {
  label: string;
  sub?: ReactNode;
  value: number;
  previousValue?: number;
  tone: KpiTone;
  icon: ReactNode;
  /** Bei Ausgaben ist ein Anstieg schlecht: Farben der Veränderung umdrehen */
  risingIsBad?: boolean;
}) {
  let badge: ReactNode = null;
  if (previousValue) {
    const pct = ((value - previousValue) / previousValue) * 100;
    const trend = Math.abs(pct) < 0.5 ? 'flat' : pct > 0 ? 'up' : 'down';
    const cls = trend === 'flat' ? 'text-text-3 bg-surface-2' : (trend === 'up') !== risingIsBad ? 'text-accent bg-accent/8' : 'text-exp-red bg-exp-red/8';
    badge = (
      <span className={`flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-lg shrink-0 ${cls}`} title="Veränderung zum Vorzeitraum">
        {trend === 'up' ? <TrendingUp size={12} /> : trend === 'down' ? <TrendingDown size={12} /> : <Minus size={12} />}
        {formatPct(Math.abs(pct), 1)}
      </span>
    );
  }
  return <Kpi label={label} sub={sub} value={formatEUR(value)} icon={icon} tone={tone} badge={badge} />;
}
