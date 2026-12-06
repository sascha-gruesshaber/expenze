import { useState } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import { Bar } from 'react-chartjs-2';
import { Chart as ChartJS, BarElement, CategoryScale, LinearScale, Tooltip, Legend, LineElement, PointElement, LineController, BarController } from 'chart.js';
import { useCategoryTrend } from '../../api/hooks';
import { formatEUR } from '../../lib/format';
import { ChartBox } from '../ChartBox';
import { useFilters } from '../../lib/filterContext';
import { keepGlobalSearch } from '../../lib/urlState';

ChartJS.register(BarElement, CategoryScale, LinearScale, Tooltip, Legend, LineElement, PointElement, LineController, BarController);

const SHORT = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
const label = (m: string) => `${SHORT[parseInt(m.slice(5)) - 1]} ${m.slice(2, 4)}`;
const eur0 = (n: number) => formatEUR(n, { decimals: 0 });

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

  if (isLoading) return <div className="h-[240px] rounded-xl bg-surface-2 animate-pulse" />;
  if (!data?.rows.length) return <div className="text-text-3 text-sm text-center py-10">Keine Ausgaben im Zeitraum</div>;
  const rows = showAll ? data.rows : data.rows.slice(0, 12);
  const accountSearch = filters.account ? { account: filters.account } : {};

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
              {data.months.map(m => <th key={m} className="text-right font-medium py-2 px-2 whitespace-nowrap">{label(m)}</th>)}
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
                    <Link to="/transactions" search={{ category: r.category, ...accountSearch } as any} className="text-text-2 hover:text-text">{r.category}</Link>
                  </td>
                  <td className="px-2"><Sparkline values={r.values} /></td>
                  {r.values.map((v, i) => (
                    <td key={i} className="text-right px-2 tabular-nums">
                      <Link
                        to="/transactions"
                        search={{ category: r.category, year: data.months[i].slice(0, 4), month: String(parseInt(data.months[i].slice(5))), ...accountSearch } as any}
                        className="block rounded px-1 -mx-1 hover:bg-accent/10"
                        style={{ color: v === 0 ? 'var(--color-text-3, #A8A29E)' : undefined, fontWeight: v === max && v > 0 ? 600 : 400 }}
                      >
                        {v === 0 ? '–' : eur0(v)}
                      </Link>
                    </td>
                  ))}
                  <td className="text-right pl-3 tabular-nums text-text-2">{eur0(r.avg)}</td>
                  <td className={`text-right pl-3 tabular-nums font-medium ${r.delta_pct === null ? 'text-text-3' : r.delta_pct > 15 ? 'text-exp-red' : r.delta_pct < -15 ? 'text-accent' : 'text-text-3'}`}>
                    {r.delta_pct === null ? 'neu' : `${r.delta_pct > 0 ? '+' : ''}${r.delta_pct} %`}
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

/** Einnahmen, Konsum, Gespartes und Sparquote je Monat. */
export function SavingsChart() {
  const { filters } = useFilters();
  const until = useUntil();
  const navigate = useNavigate();
  const { data, isLoading } = useCategoryTrend(filters.account, 12, until);
  if (isLoading) return <div className="h-[280px] rounded-xl bg-surface-2 animate-pulse" />;
  const totals = (data?.totals ?? []).filter(t => t.income > 0 || t.expenses > 0);
  if (!totals.length) return <div className="text-text-3 text-sm text-center py-10">Keine Daten</div>;

  const withRate = totals.filter(t => t.savings_rate !== null);
  // Über die Summen, nicht als Mittel der Monatsquoten: Ein Monat mit wenig Einnahmen zählt sonst so viel wie ein voller
  const rateIncome = withRate.reduce((s, t) => s + t.income, 0);
  const avgRate = rateIncome > 0 ? Math.round((withRate.reduce((s, t) => s + t.income - t.expenses - (t.rental || 0), 0) / rateIncome) * 100) : null;

  return (
    <div>
      <div className="flex gap-6 mb-4 text-[13px]">
        <div><div className="text-text-3 text-[11px] uppercase tracking-wider">Ø Sparquote</div><div className="text-[20px] font-heading font-bold text-accent">{avgRate === null ? '–' : `${avgRate} %`}</div></div>
        <div><div className="text-text-3 text-[11px] uppercase tracking-wider">Ø Überschuss</div><div className="text-[20px] font-heading font-bold text-text">{eur0(totals.reduce((s, t) => s + t.income - t.expenses, 0) / totals.length)}</div></div>
      </div>
      <ChartBox className="h-[260px]">
        <Bar
          data={{
            labels: totals.map(t => label(t.month)),
            datasets: [
              { type: 'bar' as const, label: 'Konsum', data: totals.map(t => t.expenses), backgroundColor: 'rgba(220,89,68,0.7)', stack: 'out', borderRadius: 4 },
              { type: 'bar' as const, label: 'Auf Spar- und Anlagekonten (netto)', data: totals.map(t => t.savings), backgroundColor: 'rgba(74,122,229,0.7)', stack: 'out', borderRadius: 4 },
              ...(totals.some(t => t.rental) ? [{ type: 'bar' as const, label: 'Zuschuss Vermietung', data: totals.map(t => t.rental), backgroundColor: 'rgba(212,147,13,0.7)', stack: 'out', borderRadius: 4 }] : []),
              { type: 'bar' as const, label: 'Übrig', data: totals.map(t => Math.max(0, t.surplus)), backgroundColor: 'rgba(13,147,115,0.35)', stack: 'out', borderRadius: 4 },
              { type: 'line' as const, label: 'Sparquote', data: totals.map(t => t.savings_rate), borderColor: '#0D9373', backgroundColor: '#0D9373', yAxisID: 'rate', tension: 0.3, pointRadius: 2 } as any,
            ],
          }}
          options={{
            maintainAspectRatio: false,
            interaction: { mode: 'index', intersect: false },
            onClick: (_e, els) => {
              const t = totals[els[0]?.index ?? -1];
              if (t) navigate({ to: '/transactions', search: { year: t.month.slice(0, 4), month: String(parseInt(t.month.slice(5))), ...(filters.account ? { account: filters.account } : {}) } as any });
            },
            plugins: {
              legend: { labels: { boxWidth: 10, font: { size: 11 } } },
              tooltip: {
                callbacks: {
                  label: (ctx) => ctx.dataset.yAxisID === 'rate' ? ` Sparquote: ${ctx.parsed.y ?? '–'} %` : ` ${ctx.dataset.label}: ${formatEUR(ctx.parsed.y)}`,
                  afterBody: (items) => { const t = totals[items[0].dataIndex]; return [`Einnahmen: ${formatEUR(t.income)}`]; },
                },
              },
            },
            scales: {
              x: { stacked: true, grid: { display: false }, ticks: { font: { size: 11 }, color: '#A8A29E' } },
              y: { stacked: true, grid: { color: 'rgba(0,0,0,0.04)' }, ticks: { font: { size: 11 }, color: '#A8A29E', callback: (v) => eur0(Number(v)) } },
              rate: { position: 'right', min: -50, max: 100, grid: { display: false }, ticks: { font: { size: 11 }, color: '#0D9373', callback: (v) => `${v} %` } },
            },
          }}
        />
      </ChartBox>
      <div className="mt-2 text-[12px] text-text-3">
        Sparquote = Anteil der Einnahmen, der weder ausgegeben noch in die Vermietung gesteckt wurde. Entnahmen vom Sparkonto mindern das Gesparte.{' '}
        <Link to="/flows" search={keepGlobalSearch as any} className="text-accent hover:underline">Geldflüsse ansehen</Link>
      </div>
    </div>
  );
}
