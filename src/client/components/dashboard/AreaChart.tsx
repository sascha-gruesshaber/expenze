import { Line } from 'react-chartjs-2';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Filler,
  Tooltip,
  Legend,
} from 'chart.js';
import { formatEUR, monthShort } from '../../lib/format';
import { C, alpha } from '../../lib/colors';
import { EmptyState } from '../ui/States';
import { ChartBox } from '../ChartBox';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Filler, Tooltip, Legend);

interface AreaChartProps {
  data: Array<{ month: string; income: number; expenses: number }>;
  /** Klick auf einen Monat (YYYY-MM) */
  onMonthClick?: (month: string) => void;
}


export function AreaChart({ data, onMonthClick }: AreaChartProps) {
  if (!data.length) return <EmptyState title="Keine Buchungen im Zeitraum" className="py-16" />;
  const multiYear = new Set(data.map(d => d.month.slice(0, 4))).size > 1;

  return (
    <ChartBox className="h-[280px] xl:h-auto xl:flex-1 xl:min-h-[280px]">
      <Line
        data={{
          labels: data.map((r) => monthShort(r.month, multiYear)),
          datasets: [
            {
              label: 'Einnahmen',
              data: data.map((r) => Number(r.income) || 0),
              borderColor: C.accent,
              backgroundColor: (ctx) => {
                const gradient = ctx.chart.ctx.createLinearGradient(0, 0, 0, 280);
                gradient.addColorStop(0, alpha(C.accent, 0.12));
                gradient.addColorStop(1, alpha(C.accent, 0));
                return gradient;
              },
              fill: true,
              tension: 0.15,
              borderWidth: 2.5,
              pointRadius: 0,
              pointHoverRadius: 5,
              pointHoverBackgroundColor: C.accent,
              pointHoverBorderColor: C.surface,
              pointHoverBorderWidth: 2,
            },
            {
              label: 'Ausgaben',
              data: data.map((r) => Number(r.expenses) || 0),
              borderColor: C.red,
              backgroundColor: (ctx) => {
                const gradient = ctx.chart.ctx.createLinearGradient(0, 0, 0, 280);
                gradient.addColorStop(0, alpha(C.red, 0.08));
                gradient.addColorStop(1, alpha(C.red, 0));
                return gradient;
              },
              fill: true,
              tension: 0.15,
              borderWidth: 2.5,
              pointRadius: 0,
              pointHoverRadius: 5,
              pointHoverBackgroundColor: C.red,
              pointHoverBorderColor: C.surface,
              pointHoverBorderWidth: 2,
            },
          ],
        }}
        options={{
          responsive: true,
          maintainAspectRatio: false,
          onClick: (_e, els) => {
            const row = data[els[0]?.index ?? -1];
            if (row && onMonthClick) onMonthClick(row.month);
          },
          onHover: (e, els) => {
            const t = e.native?.target as HTMLElement | undefined;
            if (t && onMonthClick) t.style.cursor = els.length ? 'pointer' : 'default';
          },
          interaction: {
            mode: 'index',
            intersect: false,
          },
          plugins: {
            legend: {
              labels: {
                color: C.text2,
                font: { family: 'DM Sans', size: 12 },
                boxWidth: 12,
                boxHeight: 2,
                usePointStyle: false,
                padding: 20,
              },
            },
            tooltip: {
              backgroundColor: C.surface,
              titleColor: C.text,
              bodyColor: C.text2,
              borderColor: C.border,
              borderWidth: 1,
              padding: 14,
              titleFont: { family: 'Bricolage Grotesque', size: 13, weight: 'bold' as const },
              bodyFont: { family: 'DM Sans', size: 12 },
              displayColors: true,
              boxWidth: 8,
              boxHeight: 8,
              boxPadding: 4,
              cornerRadius: 10,
              callbacks: {
                label: (ctx) => `  ${ctx.dataset.label}: ${formatEUR(ctx.parsed.y)}`,
              },
            },
          },
          scales: {
            x: {
              ticks: {
                color: C.text3,
                font: { family: 'DM Sans', size: 11 },
              },
              grid: { display: false },
              border: { display: false },
            },
            y: {
              beginAtZero: true,
              ticks: {
                color: C.text3,
                font: { family: 'DM Sans', size: 11 },
                callback: (v) => formatEUR(v as number, { decimals: 0 }),
                maxTicksLimit: 5,
              },
              grid: { color: C.surface2, drawTicks: false },
              border: { display: false },
            },
          },
        }}
      />
    </ChartBox>
  );
}
