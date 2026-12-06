import { useLocation } from '@tanstack/react-router';
import { Menu } from 'lucide-react';
import type { FilterState } from '../../lib/filterContext';
import { useSidebar } from '../../lib/sidebarContext';
import { pageTitle, PAGES_WITHOUT_FILTERS } from './nav';
import { PeriodPicker } from './PeriodPicker';
import { AccountPicker } from './AccountPicker';

export function Topbar({ filters, setFilters }: { filters: FilterState; setFilters: (f: FilterState) => void }) {
  const { pathname } = useLocation();
  const { setMobileOpen } = useSidebar();
  const showPickers = !PAGES_WITHOUT_FILTERS.includes(pathname);

  return (
    // Feste Mindesthöhe: Seiten mit und ohne Filterknöpfe haben dieselbe Kopfzeile
    <div className="px-4 md:px-8 py-3 min-h-14 border-b border-border flex items-center justify-between gap-3 bg-surface sticky top-0 z-10">
      <div className="flex items-center gap-3 min-w-0">
        <button
          onClick={() => setMobileOpen(true)}
          className="md:hidden text-text-2 hover:text-text transition-colors cursor-pointer p-1 -ml-1 shrink-0"
          aria-label="Menü öffnen"
        >
          <Menu size={20} strokeWidth={1.5} />
        </button>
        <h1 className="font-heading font-bold text-[15px] md:text-lg tracking-tight text-text truncate">{pageTitle(pathname)}</h1>
      </div>
      {showPickers && (
        <div className="flex gap-1.5 items-center shrink-0">
          <PeriodPicker filters={filters} setFilters={setFilters} />
          {/* Geldflüsse gelten immer über alle Konten */}
          {pathname !== '/flows' && <AccountPicker filters={filters} setFilters={setFilters} />}
        </div>
      )}
    </div>
  );
}
