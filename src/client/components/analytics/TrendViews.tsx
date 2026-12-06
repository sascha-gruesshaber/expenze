import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useCategoryTrend } from '../../api/hooks';
import { eur0, monthShort, formatPct } from '../../lib/format';
import { useFilters } from '../../lib/filterContext';
import { monthSearch, txSearch } from '../../lib/urlState';
import { EmptyState, Loading } from '../ui/States';

/** Monat für die Auswertung: gewählter Monat bzw. Dezember des gewählten Jahres, sonst neueste Daten. */
function useUntil() {
  const { filters } = useFilters();
  if (filters.dateFrom && filters.dateTo) return filters.dateTo.slice(0, 7);
  if (filters.year && filters.month) return `${filters.year}-${filters.month.padStart(2, '0')}`;
  if (filters.year) return `${filters.year}-12`;
  return undefined;
}

function Sparkline({ values }: { values: number[] }) {
  const max = Math.max(...values, 1);
  const w = 72, h = 20;
  const pts = values.map((v, i) => `${(i / Math.max(values.length - 1, 1)) * w},${h - (v / max) * h}`).join(' ');
  return (
    <svg width={w} height={h} className="overflow-visible" aria-hidden>
      <polyline points={pts} fill="none" stroke="currentColor" strokeWidth={1.5} className="text-exp-blue" />
    </svg>
  );
}

/** Tabelle: Kategorien × Monate mit Verlauf und Abweichung vom Schnitt. */
export function CategoryTrendTable() {
  const { filters } = useFilters();
  const until = useUntil();
  const [months, setMonths] = useState(6);
  const { data, isLoading } = useCategoryTrend(filters.account, months, until);
  const [showAll, setShowAll] = useState(false);

  if (isLoading) return <Loading className="h-[240px]" />;
  if (!data?.rows.length) return <EmptyState title="Keine Ausgaben im Zeitraum" />;
  const rows = showAll ? data.rows : data.rows.slice(0, 12);

  return (
    <div>
      <div className="flex justify-end gap-1 mb-3">
        {[6, 12].map(n => (
          <button key={n} onClick={() => setMonths(n)}
            className={`text-[12px] px-2.5 py-1 rounded-lg border ${months === n ? 'border-accent/40 bg-accent/10 text-accent' : 'border-border text-text-3 hover:text-text'}`}>
            {n} Monate
          </button>
        ))}
      </div>
      <div className="overflow-x-auto -mx-4 md:mx-0 px-4 md:px-0">
        <table className="w-full border-collapse text-[12px] min-w-[640px]">
          <thead>
            <tr className="text-text-3">
              <th className="text-left font-semibold py-2 pr-3 sticky left-0 bg-surface">Kategorie</th>
              <th className="py-2 px-2" />
              {data.months.map(m => <th key={m} className="text-right font-medium py-2 px-2 whitespace-nowrap">{monthShort(m)}</th>)}
              <th className="text-right font-semibold py-2 pl-3 whitespace-nowrap">Ø / Monat</th>
              <th className="text-right font-semibold py-2 pl-3 whitespace-nowrap">zuletzt</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(r => {
              const max = Math.max(...r.values, 1);
              return (
                <tr key={r.category} className="border-t border-border/60 hover:bg-surface-2/50">
                  <td className="py-2 pr-3 sticky left-0 bg-surface">
                    <Link to="/transactions" search={txSearch({ category: r.category }, filters.account)} className="text-text-2 hover:text-text">{r.category}</Link>
                  </td>
                  <td className="px-2"><Sparkline values={r.values} /></td>
                  {r.values.map((v, i) => (
                    <td key={i} className="text-right px-2 tabular-nums">
                      <Link
                        to="/transactions"
                        search={txSearch({ category: r.category, ...monthSearch(data.months[i]) }, filters.account)}
                        className={`block rounded px-1 -mx-1 hover:bg-accent/10 ${v === 0 ? 'text-text-3' : ''} ${v === max && v > 0 ? 'font-semibold' : ''}`}
                      >
                        {v === 0 ? '–' : eur0(v)}
                      </Link>
                    </td>
                  ))}
                  <td className="text-right pl-3 tabular-nums text-text-2">{eur0(r.avg)}</td>
                  <td className={`text-right pl-3 tabular-nums font-medium ${r.delta_pct === null ? 'text-text-3' : r.delta_pct > 15 ? 'text-exp-red' : r.delta_pct < -15 ? 'text-accent' : 'text-text-3'}`}>
                    {r.delta_pct === null ? 'neu' : `${r.delta_pct > 0 ? '+' : ''}${formatPct(r.delta_pct)}`}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-border font-semibold text-text">
              <td className="py-2 pr-3 sticky left-0 bg-surface">Summe</td>
              <td />
              {data.totals.map(t => <td key={t.month} className="text-right px-2 tabular-nums">{eur0(t.expenses)}</td>)}
              <td colSpan={2} />
            </tr>
          </tfoot>
        </table>
      </div>
      <div className="flex items-center justify-between mt-3 text-[12px] text-text-3">
        <span>„zuletzt“ = letzter Monat ggü. dem Schnitt davor · Klick auf einen Betrag öffnet die Buchungen</span>
        {data.rows.length > 12 && (
          <button onClick={() => setShowAll(v => !v)} className="hover:text-text">{showAll ? 'weniger' : `alle ${data.rows.length}`}</button>
        )}
      </div>
    </div>
  );
}
