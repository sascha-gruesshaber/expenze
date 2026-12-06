import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { ArrowDownLeft, ArrowUpRight, BarChart3, Repeat, Wallet, Upload } from 'lucide-react';
import {
  useMonthlyAnalysis,
  useSummary,
  useTransactions,
  useMonthOverview,
  useRecurring,
} from '../api/hooks';
import { TrendStatCard } from '../components/dashboard/TrendStatCard';
import { AreaChart } from '../components/dashboard/AreaChart';
import { RecentTransactions } from '../components/dashboard/RecentTransactions';
import { CashFlowChart } from '../components/dashboard/CashFlowChart';
import { BalanceCard, BudgetCard, Card, RecurringCard, ReviewCard } from '../components/dashboard/InsightCards';
import { useFilters } from '../lib/filterContext';

export const Route = createFileRoute('/dashboard')({
  component: DashboardPage,
});

function DashboardPage() {
  const { filters } = useFilters();
  const navigate = useNavigate();
  const { data: summary, isLoading: summaryLoading } = useSummary(filters.account);
  const { data: monthly = [] } = useMonthlyAnalysis(filters.account, { dateFrom: filters.dateFrom, dateTo: filters.dateTo });
  const { data: recentTx = [] } = useTransactions({ ...filters, limit: '6' });
  // Monatsbezogene Auswertungen: gewählter Monat oder neuester Monat mit Daten
  const focusMonth = filters.year && filters.month ? `${filters.year}-${filters.month.padStart(2, '0')}` : undefined;
  const { data: overview } = useMonthOverview(filters.account, focusMonth);
  const { data: recurring } = useRecurring(filters.account);

  let filtered = monthly;
  if (filters.dateFrom && filters.dateTo) {
    filtered = filtered.filter((r) => r.month && r.month >= filters.dateFrom!.slice(0, 7) && r.month <= filters.dateTo!.slice(0, 7));
  } else {
    if (filters.year) filtered = filtered.filter((r) => r.month?.startsWith(filters.year));
    if (filters.month) filtered = filtered.filter((r) => r.month?.endsWith(filters.month.padStart(2, '0')));
  }

  const income = filtered.reduce((s, r) => s + (Number(r.income) || 0), 0);
  const expenses = filtered.reduce((s, r) => s + (Number(r.expenses) || 0), 0);
  const balance = income - expenses;
  const months = Math.max(filtered.length, 1);

  let prevIncome = 0;
  let prevExpenses = 0;
  if (filters.year && filters.month) {
    const m = parseInt(filters.month);
    const y = parseInt(filters.year);
    const key = `${m === 1 ? y - 1 : y}-${String(m === 1 ? 12 : m - 1).padStart(2, '0')}`;
    const prev = monthly.filter((r) => r.month === key);
    prevIncome = prev.reduce((s, r) => s + (Number(r.income) || 0), 0);
    prevExpenses = prev.reduce((s, r) => s + (Number(r.expenses) || 0), 0);
  } else if (filters.year && !filters.month) {
    const prev = monthly.filter((r) => r.month?.startsWith(String(parseInt(filters.year) - 1)));
    prevIncome = prev.reduce((s, r) => s + (Number(r.income) || 0), 0);
    prevExpenses = prev.reduce((s, r) => s + (Number(r.expenses) || 0), 0);
  }

  const chartData = filters.dateFrom && filters.dateTo
    ? filtered
    : filters.year ? monthly.filter((r) => r.month?.startsWith(filters.year)) : monthly.slice(-24);

  const openMonth = (month: string) => navigate({
    to: '/transactions',
    search: { year: month.slice(0, 4), month: String(parseInt(month.slice(5))), ...(filters.account ? { account: filters.account } : {}) } as any,
  });

  // Rückblick über den letzten abgeschlossenen Monat. Ein laufender Monat (z. B. am 4. Dezember) taugt nicht für einen
  // Rückblick; ihn gibt es nur als „Zwischenstand“, wenn er oben ausgewählt ist.
  const todayMonth = new Date().toLocaleDateString('sv-SE').slice(0, 7);
  const overviewRunning = !!overview && overview.progress < 1 && overview.month >= todayMonth;
  const reviewMonth = focusMonth ?? (overview ? (overviewRunning ? shiftMonth(overview.month, -1) : overview.month) : undefined);
  const reviewRunning = overviewRunning && reviewMonth === overview?.month;

  const periodLabel = filters.year && filters.month ? 'im Monat' : filters.year ? `in ${filters.year}` : filters.dateFrom ? 'im Zeitraum' : 'gesamt';

  if (!filters.account && !summaryLoading && Number(summary?.stats?.total_transactions || 0) === 0) {
    return (
      <div className="max-w-lg mx-auto text-center py-20">
        <div className="w-14 h-14 rounded-2xl bg-accent/10 text-accent flex items-center justify-center mx-auto mb-4"><Upload size={24} /></div>
        <h2 className="font-heading font-bold text-xl text-text mb-2">Willkommen bei expenze</h2>
        <p className="text-[14px] text-text-3 mb-6">Lade einen Kontoauszug hoch (CSV, MT940, CAMT oder PDF). Danach siehst du hier Fixkosten, Budgets und alles, was auffällt.</p>
        <Link to="/import" search={{} as any} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-accent text-white text-[14px] font-medium hover:bg-accent/90">
          <Upload size={16} /> Kontoauszug importieren
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <TrendStatCard label={`Einnahmen ${periodLabel}`} value={income} previousValue={prevIncome || undefined} color="green" icon={<ArrowDownLeft size={20} />} />
        <TrendStatCard label={`Ausgaben ${periodLabel}`} value={expenses} previousValue={prevExpenses || undefined} risingIsBad color="red" icon={<ArrowUpRight size={20} />} />
        <TrendStatCard label={months > 1 ? `Überschuss (Ø ${Math.round(balance / months).toLocaleString('de-DE')} € / Monat)` : 'Überschuss'} value={balance} color={balance >= 0 ? 'green' : 'red'} icon={<Wallet size={20} />} />
        <TrendStatCard label="Fixkosten pro Monat" value={recurring?.monthly_total ?? 0} color="blue" icon={<Repeat size={20} />} />
      </div>

      {/* minmax(0,…): Spalten dürfen schmaler werden als die zuletzt gezeichnete Diagrammbreite */}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_380px] gap-4">
        <Card
          title={<span className="flex items-center gap-2.5"><BarChart3 size={16} className="text-text-3" /> Einnahmen vs. Ausgaben</span>}
          right={`${chartData.length} Monate · Klick öffnet die Buchungen`}
        >
          <AreaChart data={chartData} onMonthClick={openMonth} />
        </Card>
        {/* Auffälligkeiten beziehen sich auf die letzten Wochen, also nur beim neuesten Monat zeigen */}
        <ReviewCard month={reviewMonth} running={reviewRunning} account={filters.account} latestDate={overview?.latest_date} showAnomalies={!focusMonth || !!overview?.is_current} />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        <BudgetCard overview={overview} account={filters.account} />
        <RecurringCard account={filters.account} />
        <Card title="Letzte Buchungen" right={<Link to="/transactions" search={(filters.account ? { account: filters.account } : {}) as any} className="hover:text-text">alle</Link>}>
          <RecentTransactions transactions={recentTx} />
        </Card>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[repeat(auto-fit,minmax(min(440px,100%),1fr))] gap-4">
        <Card title="Netto-Cashflow" right="Monatlich + kumuliert">
          <CashFlowChart data={chartData} />
        </Card>
        <BalanceCard account={filters.account} />
      </div>
    </div>
  );
}

/** „2026-12“ um n Monate verschieben */
function shiftMonth(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}
