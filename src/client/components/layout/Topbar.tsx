import { useLocation } from '@tanstack/react-router';
import type { FilterState } from '../../lib/filterContext';
import { pageTitle, PAGES_WITHOUT_FILTERS } from './nav';
import { PeriodPicker } from './PeriodPicker';
import { AccountPicker } from './AccountPicker';
import { QuickSearch } from './QuickSearch';

export function Topbar({ filters, setFilters }: { filters: FilterState; setFilters: (f: FilterState) => void }) {
  const { pathname } = useLocation();
  const showPickers = !PAGES_WITHOUT_FILTERS.includes(pathname);
  const periodSet = !!(filters.year || filters.month || filters.dateFrom);

  return (
    // Feste Mindesthöhe: Seiten mit und ohne Filterknöpfe haben dieselbe Kopfzeile. Am Handy bleibt alles in
    // einer Zeile: Die Filter zeigen dort nur ihr Symbol, bis einer gesetzt ist.
    <div className="px-4 md:px-8 py-2.5 min-h-14 shrink-0 flex items-center justify-between gap-3 bg-bg border-b border-border sticky top-0 z-10">
      <h1 className="font-heading font-semibold text-[17px] md:text-[19px] text-text truncate min-w-0">{pageTitle(pathname)}</h1>
      <div className="flex gap-2 items-center shrink-0">
        {showPickers && <PeriodPicker filters={filters} setFilters={setFilters} />}
        {/* Geldflüsse gelten immer über alle Konten */}
        {showPickers && pathname !== '/flows' && <AccountPicker filters={filters} setFilters={setFilters} compact={periodSet} />}
        <QuickSearch />
      </div>
    </div>
  );
}
