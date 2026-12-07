import { useLocation } from '@tanstack/react-router';
import type { FilterState } from '../../lib/filterContext';
import { activeNav, pageTitle, PAGES_WITHOUT_FILTERS, TAB_ITEMS } from './nav';
import { PeriodPicker } from './PeriodPicker';
import { AccountPicker } from './AccountPicker';
import { QuickSearch } from './QuickSearch';

export function Topbar({ filters, setFilters }: { filters: FilterState; setFilters: (f: FilterState) => void }) {
  const { pathname } = useLocation();
  const showPickers = !PAGES_WITHOUT_FILTERS.includes(pathname);
  // Am Handy ist neben den Filtern kein Platz für den Titel. Bei Seiten aus der Leiste unten zeigt die Leiste,
  // wo man ist; alle anderen bekommen den Titel in eine eigene Zeile.
  const inTabBar = TAB_ITEMS.some((i) => i.to === activeNav(pathname));
  const titleCls = !showPickers ? '' : inTabBar ? 'max-sm:sr-only' : 'max-sm:w-full';

  return (
    // Feste Mindesthöhe: Seiten mit und ohne Filterknöpfe haben dieselbe Kopfzeile
    <div className={`px-4 md:px-8 py-2.5 min-h-14 shrink-0 flex items-center justify-between gap-x-3 gap-y-2 bg-bg border-b border-border sticky top-0 z-10 ${showPickers ? 'max-sm:flex-wrap' : ''}`}>
      <h1 className={`font-heading font-semibold text-[17px] md:text-[19px] text-text truncate min-w-0 ${titleCls}`}>{pageTitle(pathname)}</h1>
      <div className="flex gap-2 items-center shrink-0">
        {showPickers && <PeriodPicker filters={filters} setFilters={setFilters} />}
        {/* Geldflüsse gelten immer über alle Konten */}
        {showPickers && pathname !== '/flows' && <AccountPicker filters={filters} setFilters={setFilters} />}
        <QuickSearch />
      </div>
    </div>
  );
}
