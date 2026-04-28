import { useEffect, useMemo, useRef } from 'react';
import { Chart, registerables } from 'chart.js';
import { useCategoryMonthly } from '../../api/hooks';
import { fmt } from '../../lib/format';

Chart.register(...registerables);

const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];

interface CategoryTrendChartProps {
  category: string;
  direction: string;
  filters: {
    year?: string;
    account?: string;
    dateFrom?: string;
    dateTo?: string;
  };
}

export function CategoryTrendChart({ category, direction, filters }: CategoryTrendChartProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const chartRef = useRef<Chart | null>(null);
  const { data = [], isLoading } = useCategoryMonthly({ ...filters, category, direction });

  const { labels, values, total, max, average } = useMemo(() => {
    const labels = data.map((entry) => {
      const [year, month] = entry.month.split('-');
      return `${MONTH_LABELS[Number(month) - 1]} ${year.slice(2)}`;
    });
    const values = data.map((entry) => Number(entry.categories[category] || 0));
    const total = values.reduce((sum, value) => sum + value, 0);
    const max = values.length ? Math.max(...values) : 0;
    const average = values.length ? total / values.length : 0;
    return { labels, values, total, max, average };
  }, [category, data]);

  useEffect(() => {
    if (!canvasRef.current) return;

    chartRef.current?.destroy();
    chartRef.current = null;

    if (labels.length === 0) return;

    chartRef.current = new Chart(canvasRef.current, {
      type: 'line',
      data: {
        labels,
        datasets: [
          {
            label: category,
            data: values,
            fill: true,
            backgroundColor: '#0D937326',
            borderColor: '#0D9373',
            borderWidth: 2,
            pointRadius: 3,
            pointHoverRadius: 5,
            pointBackgroundColor: '#0D9373',
            tension: 0.3,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: '#FFFFFF',
            titleColor: '#1C1917',
            bodyColor: '#78716C',
            borderColor: '#E5E3DC',
            borderWidth: 1,
            titleFont: { family: '"DM Sans"', weight: '600' as any, size: 12 },
            bodyFont: { family: '"DM Sans"', size: 11 },
            padding: 10,
            cornerRadius: 10,
            callbacks: {
              label: (ctx: any) => ` ${fmt(Number(ctx.parsed.y || 0))}`,
            },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { font: { family: '"DM Sans"', size: 11 }, color: '#A8A29E' },
            border: { display: false },
          },
          y: {
            beginAtZero: true,
            grid: { color: '#F0EFEB' },
            ticks: {
              font: { family: '"DM Sans"', size: 11 },
              color: '#A8A29E',
              callback: (value: any) => fmt(Number(value)),
            },
            border: { display: false },
          },
        },
      },
    });

    return () => {
      chartRef.current?.destroy();
      chartRef.current = null;
    };
  }, [category, labels, values]);

  const directionLabel = direction === 'credit' ? 'Einnahmen' : direction === 'debit' ? 'Ausgaben' : 'alle Buchungen';

  return (
    <div className="bg-surface rounded-2xl shadow-card border border-border p-5 mb-4">
      <div className="flex flex-wrap items-start justify-between gap-4 mb-4">
        <div>
          <div className="text-[11px] uppercase tracking-wider text-text-3 font-semibold mb-1">Kategorie-Verlauf</div>
          <h2 className="font-heading text-[18px] font-semibold text-text">{category}</h2>
          <div className="text-[12px] text-text-3 mt-1">{directionLabel}</div>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 w-full md:w-auto">
          <Metric label="Summe" value={fmt(total)} />
          <Metric label="Monate" value={String(values.length)} />
          <Metric label="Ø Monat" value={fmt(average)} />
          <Metric label="Max. Monat" value={fmt(max)} />
        </div>
      </div>

      <div className="h-[220px]">
        {isLoading ? (
          <div className="h-full flex items-center justify-center text-text-3 text-[13px]">Lade Verlauf...</div>
        ) : values.length === 0 ? (
          <div className="h-full flex items-center justify-center text-text-3 text-[13px]">Keine Monatsdaten für diese Auswahl</div>
        ) : (
          <canvas ref={canvasRef} />
        )}
      </div>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-surface-2/50 rounded-lg px-3 py-2 min-w-[100px]">
      <div className="text-[10px] uppercase tracking-wider text-text-3 font-semibold">{label}</div>
      <div className="text-[13px] font-semibold text-text truncate" title={value}>{value}</div>
    </div>
  );
}
