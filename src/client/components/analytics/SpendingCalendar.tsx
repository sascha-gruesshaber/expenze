import { ResponsiveCalendar } from '@nivo/calendar';
import { nivoTheme, calendarColors, C } from '../../lib/colors';
import { useChartTheme } from '../../lib/theme';
import { MONTHS_SHORT, eur0, fmtDate } from '../../lib/format';
import { useDailySpending, useSummary } from '../../api/hooks';
import { useFilters } from '../../lib/filterContext';
import { EmptyState, Loading } from '../ui/States';

export function SpendingCalendar() {
  useChartTheme();
  const { filters } = useFilters();
  const { data: summary } = useSummary(filters.account);
  // Ohne Jahresfilter das Jahr der neuesten Buchung, nicht das Kalenderjahr (Importe hinken hinterher)
  const year = filters.year || summary?.stats?.latest?.slice(0, 4) || String(new Date().getFullYear());
  const { data = [], isLoading } = useDailySpending({ ...filters, year });

  if (isLoading) return <Loading className="h-[200px]" />;
  if (data.length === 0) return <EmptyState title={`Keine Ausgaben in ${year}`} className="h-[200px]" />;

  const maxValue = Math.max(...data.map(d => d.value), 1);

  return (
    <div className="overflow-x-auto -mx-4 md:mx-0 px-4 md:px-0">
      <div className="h-[200px] min-w-[700px]">
        <ResponsiveCalendar
          data={data}
          theme={nivoTheme()}
          from={`${year}-01-01`}
          to={`${year}-12-31`}
          emptyColor={C.surface2}
          colors={calendarColors()}
          minValue={0}
          maxValue={maxValue}
          margin={{ top: 20, right: 20, bottom: 10, left: 30 }}
          yearSpacing={40}
          monthBorderWidth={0}
          monthSpacing={4}
          dayBorderWidth={1}
          dayBorderColor={C.surface}
          daySpacing={2}
          monthLegend={(_year, _month, date) => MONTHS_SHORT[date.getMonth()]}
          tooltip={({ day, value }) => (
            <div className="bg-surface border border-border rounded-xl px-3 py-2 shadow-lg text-[12px]">
              <div className="text-text-2">{fmtDate(day)}</div>
              <strong>{value != null ? eur0(Number(value)) : 'Keine Ausgaben'}</strong>
            </div>
          )}
        />
      </div>
    </div>
  );
}
