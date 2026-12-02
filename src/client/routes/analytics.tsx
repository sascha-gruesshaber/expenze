import { createFileRoute } from '@tanstack/react-router';
import { lazy, Suspense } from 'react';
import { ChartCard } from '../components/analytics/ChartCard';

const SankeyChart = lazy(() => import('../components/analytics/SankeyChart').then(m => ({ default: m.SankeyChart })));
const SpendingTreemap = lazy(() => import('../components/analytics/SpendingTreemap').then(m => ({ default: m.SpendingTreemap })));
const SpendingCalendar = lazy(() => import('../components/analytics/SpendingCalendar').then(m => ({ default: m.SpendingCalendar })));
const CategoryTrendTable = lazy(() => import('../components/analytics/TrendViews').then(m => ({ default: m.CategoryTrendTable })));
const SavingsChart = lazy(() => import('../components/analytics/TrendViews').then(m => ({ default: m.SavingsChart })));

export const Route = createFileRoute('/analytics')({
  component: AnalyticsPage,
});

function ChartFallback() {
  return <div className="h-[320px] flex items-center justify-center"><span className="spinner" /></div>;
}

function AnalyticsPage() {
  return (
    <div className="space-y-5">
      <ChartCard title="Kategorien im Verlauf" subtitle="Netto-Ausgaben je Monat, Erstattungen abgezogen">
        <Suspense fallback={<ChartFallback />}>
          <CategoryTrendTable />
        </Suspense>
      </ChartCard>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <ChartCard title="Sparquote" subtitle="Konsum, Gespartes und Rest je Monat">
          <Suspense fallback={<ChartFallback />}>
            <SavingsChart />
          </Suspense>
        </ChartCard>
        <ChartCard title="Ausgaben nach Kategorie" subtitle="Treemap">
          <Suspense fallback={<ChartFallback />}>
            <SpendingTreemap />
          </Suspense>
        </ChartCard>
      </div>

      <ChartCard title="Geldfluss" subtitle="Einnahmen → Konto → Ausgaben">
        <Suspense fallback={<ChartFallback />}>
          <SankeyChart />
        </Suspense>
      </ChartCard>

      <ChartCard title="Ausgaben-Kalender" subtitle="Tagesausgaben">
        <Suspense fallback={<ChartFallback />}>
          <SpendingCalendar />
        </Suspense>
      </ChartCard>
    </div>
  );
}
