import { Line } from 'react-chartjs-2';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Filler,
  Tooltip,
} from 'chart.js';
import { formatEUR, monthShort } from '../../lib/format';
import { C, alpha } from '../../lib/colors';
import { EmptyState } from '../ui/States';
import { ChartBox } from '../ChartBox';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Filler, Tooltip);

interface CashFlowChartProps {
  data: Array<{ month: string; income: number; expenses: number }>;
}


export function CashFlowChart({ data }: CashFlowChartProps) {
  if (!data.length) return <EmptyState title="Keine Buchungen im Zeitraum" className="py-10" />;

  const netFlow = data.map((r) => Number(r.income) - Number(r.expenses));
  let cumulative = 0;
  const runningBalance = netFlow.map((n) => {
    cumulative += n;
    return cumulative;
  });

  return (
    <ChartBox className="h-[180px]">
      <Line
        data={{
          labels: data.map((r) => monthShort(r.month, false)),
          datasets: [
            {
              label: 'Netto-Cashflow',
              data: netFlow,
              borderColor: C.blue,
              backgroundColor: (ctx) => {
                const gradient = ctx.chart.ctx.createLinearGradient(0, 0, 0, 180);
                gradient.addColorStop(0, alpha(C.blue, 0.08));
                gradient.addColorStop(1, alpha(C.blue, 0));
                return gradient;
              },
              fill: true,
              tension: 0.4,
              borderWidth: 2.5,
              pointRadius: 3,
              pointBackgroundColor: C.blue,
              pointBorderColor: C.surface,
              pointBorderWidth: 2,
              pointHoverRadius: 5,
            },
            {
              label: 'Kumuliert',
              data: runningBalance,
              borderColor: C.purple,
              borderDash: [5, 5],
              tension: 0.4,
              borderWidth: 1.5,
              pointRadius: 0,
              pointHoverRadius: 4,
              pointHoverBackgroundColor: C.purple,
              pointHoverBorderColor: C.surface,
              pointHoverBorderWidth: 2,
            },
          ],
        }}
        options={{
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: {
              labels: {
                color: C.text2,
                font: { family: 'DM Sans', size: 11 },
                boxWidth: 12,
                boxHeight: 2,
                padding: 16,
              },
            },
            tooltip: {
              backgroundColor: C.surface,
              titleColor: C.text,
              bodyColor: C.text2,
              borderColor: C.border,
              borderWidth: 1,
              padding: 12,
              cornerRadius: 10,
              titleFont: { family: 'Bricolage Grotesque', size: 12, weight: 'bold' as const },
              bodyFont: { family: 'DM Sans', size: 11 },
              callbacks: {
                label: (ctx) => `  ${ctx.dataset.label}: ${formatEUR(ctx.parsed.y)}`,
              },
            },
          },
          scales: {
            x: {
              ticks: { color: C.text3, font: { family: 'DM Sans', size: 10 } },
              grid: { display: false },
              border: { display: false },
            },
            y: {
              ticks: {
                color: C.text3,
                font: { family: 'DM Sans', size: 10 },
                callback: (v) => formatEUR(v as number),
                maxTicksLimit: 4,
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
