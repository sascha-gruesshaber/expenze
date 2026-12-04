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
import { fmt } from '../../lib/format';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Filler, Tooltip, Legend);

interface AreaChartProps {
  data: Array<{ month: string; income: number; expenses: number }>;
  /** Klick auf einen Monat (YYYY-MM) */
  onMonthClick?: (month: string) => void;
}

function formatMonth(m: string, withYear = false) {
  const [year, month] = m.split('-');
  const names = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
  const name = names[parseInt(month) - 1] || m;
  return withYear ? `${name} ${year.slice(2)}` : name;
}

export function AreaChart({ data, onMonthClick }: AreaChartProps) {
  if (!data.length) {
    return <div className="text-text-3 text-sm text-center py-16">Keine Daten vorhanden</div>;
  }

  return (
    // Das Diagramm liegt absolut im Rahmen: Die Canvas-Größe wirkt so nicht auf das Layout zurück
    // (sonst kann die Grid-Spalte nicht mehr schmaler werden und die Seite scrollt seitlich).
    <div className="h-[280px] xl:h-auto xl:flex-1 xl:min-h-[280px] relative min-w-0">
      <div className="absolute inset-0">
      <Line
        data={{
          labels: data.map((r) => formatMonth(r.month, new Set(data.map(d => d.month.slice(0, 4))).size > 1)),
          datasets: [
            {
              label: 'Einnahmen',
              data: data.map((r) => Number(r.income) || 0),
              borderColor: '#0D9373',
              backgroundColor: (ctx) => {
                const gradient = ctx.chart.ctx.createLinearGradient(0, 0, 0, 280);
                gradient.addColorStop(0, 'rgba(13,147,115,0.12)');
                gradient.addColorStop(1, 'rgba(13,147,115,0.0)');
                return gradient;
              },
              fill: true,
              tension: 0.15,
              borderWidth: 2.5,
              pointRadius: 0,
              pointHoverRadius: 5,
              pointHoverBackgroundColor: '#0D9373',
              pointHoverBorderColor: '#FFFFFF',
              pointHoverBorderWidth: 2,
            },
            {
              label: 'Ausgaben',
              data: data.map((r) => Number(r.expenses) || 0),
              borderColor: '#DC5944',
              backgroundColor: (ctx) => {
                const gradient = ctx.chart.ctx.createLinearGradient(0, 0, 0, 280);
                gradient.addColorStop(0, 'rgba(220,89,68,0.08)');
                gradient.addColorStop(1, 'rgba(220,89,68,0.0)');
                return gradient;
              },
              fill: true,
              tension: 0.15,
              borderWidth: 2.5,
              pointRadius: 0,
              pointHoverRadius: 5,
              pointHoverBackgroundColor: '#DC5944',
              pointHoverBorderColor: '#FFFFFF',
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
                color: '#78716C',
                font: { family: 'DM Sans', size: 12 },
                boxWidth: 12,
                boxHeight: 2,
                usePointStyle: false,
                padding: 20,
              },
            },
            tooltip: {
              backgroundColor: '#FFFFFF',
              titleColor: '#1C1917',
              bodyColor: '#78716C',
              borderColor: '#E5E3DC',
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
                label: (ctx) => `  ${ctx.dataset.label}: ${fmt(ctx.parsed.y)}`,
              },
            },
          },
          scales: {
            x: {
              ticks: {
                color: '#A8A29E',
                font: { family: 'DM Sans', size: 11 },
              },
              grid: { display: false },
              border: { display: false },
            },
            y: {
              beginAtZero: true,
              ticks: {
                color: '#7F7872',
                font: { family: 'DM Sans', size: 11 },
                callback: (v) => fmt(v as number),
                maxTicksLimit: 5,
              },
              grid: { color: '#F0EFEB', drawTicks: false },
              border: { display: false },
            },
          },
        }}
      />
      </div>
    </div>
  );
}
