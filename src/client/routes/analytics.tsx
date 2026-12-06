import { createFileRoute, Link } from '@tanstack/react-router';
import { lazy, Suspense } from 'react';
import { Card } from '../components/ui/Card';
import { Loading } from '../components/ui/States';
import { keepGlobalSearch } from '../lib/urlState';

const SpendingTreemap = lazy(() => import('../components/analytics/SpendingTreemap').then(m => ({ default: m.SpendingTreemap })));
const SpendingCalendar = lazy(() => import('../components/analytics/SpendingCalendar').then(m => ({ default: m.SpendingCalendar })));
const CategoryTrendTable = lazy(() => import('../components/analytics/TrendViews').then(m => ({ default: m.CategoryTrendTable })));

export const Route = createFileRoute('/analytics')({
  component: AnalyticsPage,
});

function AnalyticsPage() {
  const fallback = <Loading className="h-[320px]" />;
  return (
    <div className="space-y-5">
      <Card title="Kategorien im Verlauf" right="Netto-Ausgaben je Monat, Erstattungen abgezogen">
        <Suspense fallback={fallback}><CategoryTrendTable /></Suspense>
      </Card>

      <Card title="Ausgaben nach Kategorie" right="Anteil je Kategorie">
        <Suspense fallback={fallback}><SpendingTreemap /></Suspense>
      </Card>

      <Card title="Ausgaben-Kalender" right="Ausgaben je Tag">
        <Suspense fallback={fallback}><SpendingCalendar /></Suspense>
      </Card>

      <div className="text-[12px] text-text-3">
        Woher das Geld kam, wohin es ging und wie viel du gespart hast, zeigt{' '}
        <Link to="/flows" search={keepGlobalSearch} className="text-accent hover:underline">Geldflüsse</Link>.
      </div>
    </div>
  );
}
