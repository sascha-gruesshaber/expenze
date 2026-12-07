import { useMemo, useState } from 'react';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { Upload } from 'lucide-react';
import {
  useMonthlyAnalysis,
  useSummary,
  useTransactions,
  useMonthOverview,
  useRecurring,
} from '../api/hooks';
import { AreaChart } from '../components/dashboard/AreaChart';
import { CashFlowChart } from '../components/dashboard/CashFlowChart';
import { PaceChart } from '../components/dashboard/PaceChart';
import { CategoryBand } from '../components/dashboard/CategoryBand';
import { DayList } from '../components/dashboard/DayList';
import { leadSentence } from '../components/dashboard/leadSentence';
import { Anomalies, BalanceCard, BudgetCard, RecurringCard, ReviewCard, Upcoming } from '../components/dashboard/InsightCards';
import { TransactionDrawer } from '../components/transactions/TransactionDrawer';
import { Card } from '../components/ui/Card';
import { Loading } from '../components/ui/States';
import { useFilters } from '../lib/filterContext';
import { categoryColors } from '../lib/categoryColors';
import { monthSearch, txSearch } from '../lib/urlState';
import { eur0, formatEUR } from '../lib/format';

export const Route = createFileRoute('/dashboard')({
  component: DashboardPage,
});

function DashboardPage() {
  const { filters } = useFilters();
  const navigate = useNavigate();
  const { data: summary, isLoading: summaryLoading } = useSummary(filters.account);
  const { data: monthly = [] } = useMonthlyAnalysis(filters.account, { dateFrom: filters.dateFrom, dateTo: filters.dateTo });
  const { data: recentTx = [] } = useTransactions({ ...filters, limit: '8' });
  // Monatsbezogene Auswertungen: gewählter Monat oder neuester Monat mit Daten
  const focusMonth = filters.year && filters.month ? `${filters.year}-${filters.month.padStart(2, '0')}` : undefined;
  const { data: overview } = useMonthOverview(filters.account, focusMonth);
  const { data: recurring } = useRecurring(filters.account);
  const [openId, setOpenId] = useState<number | null>(null);
  const colorOf = useMemo(() => categoryColors(overview?.categories ?? []), [overview]);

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

  const chartData = filters.dateFrom && filters.dateTo
    ? filtered
    : filters.year ? monthly.filter((r) => r.month?.startsWith(filters.year)) : monthly.slice(-24);

  const openMonth = (month: string) => navigate({ to: '/transactions', search: txSearch(monthSearch(month), filters.account) });

  // Rückblick über den letzten abgeschlossenen Monat. Ein laufender Monat (z. B. am 4. Dezember) taugt nicht für einen
  // Rückblick; ihn gibt es nur als „Zwischenstand“, wenn er oben ausgewählt ist.
  const todayMonth = new Date().toLocaleDateString('sv-SE').slice(0, 7);
  const running = !!overview && overview.is_current && overview.progress < 1;
  const overviewRunning = !!overview && overview.progress < 1 && overview.month >= todayMonth;
  const reviewMonth = focusMonth ?? (overview ? (overviewRunning ? shiftMonth(overview.month, -1) : overview.month) : undefined);
  const reviewRunning = overviewRunning && reviewMonth === overview?.month;

  const periodLabel = filters.year && filters.month ? 'im Monat' : filters.year ? `in ${filters.year}` : filters.dateFrom ? 'im Zeitraum' : 'insgesamt';

  if (!filters.account && !summaryLoading && Number(summary?.stats?.total_transactions || 0) === 0) {
    return (
      <div className="max-w-lg mx-auto text-center py-20">
        <h2 className="font-heading font-semibold text-[26px] leading-tight text-text mb-3">Willkommen bei expenze</h2>
        <p className="text-[15px] text-text-2 mb-7">Lade einen Kontoauszug hoch (CSV, MT940, CAMT oder PDF). Danach siehst du hier, wohin dein Geld geht, was fest abgeht und was auffällt.</p>
        <Link to="/import" className="inline-flex items-center gap-2 h-11 px-5 rounded-xl bg-accent text-on-accent text-[14px] font-semibold hover:bg-accent-2 transition-colors">
          <Upload size={16} /> Kontoauszug importieren
        </Link>
      </div>
    );
  }

  const openTx = recentTx.find((t) => t.id === openId) ?? null;

  return (
    <div className="space-y-8 max-w-[1240px]">
      {!overview ? <Loading className="h-64" /> : (
        <>
          <section className="grid grid-cols-1 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] gap-x-12 gap-y-6 items-start">
            <div>
              <p className="font-heading font-semibold text-[24px] sm:text-[28px] xl:text-[34px] leading-[1.18] text-text text-balance">{leadSentence(overview)}</p>
              <dl className="flex flex-wrap gap-x-8 gap-y-3 mt-6">
                <Fact label="Einnahmen" value={eur0(overview.income)} />
                <Fact label="Fixkosten im Monat" value={eur0(recurring?.monthly_total ?? 0)} />
                {running && overview.pace.projected !== null
                  ? <Fact label="Hochrechnung zum Monatsende" value={eur0(overview.pace.projected)} />
                  : <Fact label="Übrig geblieben" value={formatEUR(overview.income - overview.expenses, { decimals: 0, sign: true })} />}
              </dl>
            </div>
            <PaceChart pace={overview.pace} income={overview.income} month={overview.month} />
          </section>

          {overview.expenses > 0 && (
            <section className="border-t border-border pt-6">
              <h2 className="font-heading font-semibold text-[15px] text-text mb-3">Wohin es ging</h2>
              <CategoryBand overview={overview} colorOf={colorOf} account={filters.account} />
            </section>
          )}
        </>
      )}

      <section className="border-t border-border pt-6 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_340px] gap-x-12 gap-y-8">
        <div>
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="font-heading font-semibold text-[15px] text-text">Buchungen</h2>
            <Link to="/transactions" search={txSearch({}, filters.account)} className="text-[13px] text-text-2 hover:text-text underline underline-offset-2 decoration-border-2">Alle Buchungen</Link>
          </div>
          {recentTx.length
            ? <DayList transactions={recentTx} colorOf={colorOf} onOpen={(tx) => setOpenId(tx.id)} />
            : <p className="text-[13px] text-text-3 py-6">Keine Buchungen in diesem Zeitraum.</p>}
        </div>
        <div className="space-y-7">
          {/* Auffälligkeiten beziehen sich auf die letzten Wochen, also nur beim neuesten Monat zeigen */}
          {(!focusMonth || !!overview?.is_current) && <Anomalies account={filters.account} />}
          <Upcoming account={filters.account} after={overview?.latest_date} />
        </div>
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_380px] gap-4">
        <Card title="Einnahmen und Ausgaben" right={`${chartData.length} Monate, ein Klick öffnet die Buchungen`}>
          <dl className="flex flex-wrap gap-x-8 gap-y-2 mb-4">
            <Fact small label={`Einnahmen ${periodLabel}`} value={eur0(income)} />
            <Fact small label={`Ausgaben ${periodLabel}`} value={eur0(expenses)} />
            <Fact small label={filtered.length > 1 ? `Überschuss, im Schnitt ${eur0(balance / filtered.length)} pro Monat` : 'Überschuss'} value={formatEUR(balance, { decimals: 0, sign: true })} />
          </dl>
          <AreaChart data={chartData} onMonthClick={openMonth} />
        </Card>
        <ReviewCard month={reviewMonth} running={reviewRunning} latestDate={overview?.latest_date} />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <BudgetCard overview={overview} account={filters.account} />
        <RecurringCard account={filters.account} />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[repeat(auto-fit,minmax(min(440px,100%),1fr))] gap-4">
        <Card title="Netto-Cashflow" right="Monatlich und aufgelaufen">
          <CashFlowChart data={chartData} />
        </Card>
        <BalanceCard account={filters.account} />
      </div>

      <TransactionDrawer tx={openTx} onClose={() => setOpenId(null)} />
    </div>
  );
}

function Fact({ label, value, small }: { label: string; value: string; small?: boolean }) {
  return (
    <div>
      <dt className="text-[12.5px] text-text-3">{label}</dt>
      <dd className={`num font-semibold text-text ${small ? 'text-[16px]' : 'text-[20px] mt-0.5'}`}>{value}</dd>
    </div>
  );
}

/** „2026-12“ um n Monate verschieben */
function shiftMonth(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}
