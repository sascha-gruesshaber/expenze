import { createRootRoute, Outlet, useLocation, useNavigate } from '@tanstack/react-router';
import { useEffect, useCallback } from 'react';
import { useUrlState, validateGlobalSearch } from '../lib/urlState';
import { Rail } from '../components/layout/Rail';
import { TabBar } from '../components/layout/TabBar';
import { Topbar } from '../components/layout/Topbar';
import { FilterContext, type FilterState } from '../lib/filterContext';
import { useSession } from '../lib/auth';
// Setzt das Theme und hält es aktuell (Wechsel am Gerät, anderer Tab)
import '../lib/theme';
import { Loading } from '../components/ui/States';

export const Route = createRootRoute({
  validateSearch: validateGlobalSearch,
  component: RootLayout,
});

function RootLayout() {
  // Globale Filter liegen in der URL (Reload, Zurück, Links)
  const [urlFilters, setUrlFilters] = useUrlState({ year: '', month: '', account: '', dateFrom: '', dateTo: '' });
  const filters: FilterState = urlFilters;
  const setFilters = useCallback((f: FilterState) => {
    setUrlFilters({ year: f.year || '', month: f.month || '', account: f.account || '', dateFrom: f.dateFrom || '', dateTo: f.dateTo || '' });
  }, [setUrlFilters]);
  const { data: session, isPending } = useSession();
  const location = useLocation();
  const navigate = useNavigate();

  const isLoginPage = location.pathname === '/login';

  useEffect(() => {
    if (!isPending && !session && !isLoginPage) {
      navigate({ to: '/login' });
    }
  }, [isPending, session, isLoginPage, navigate]);

  if (isLoginPage) return <Outlet />;
  if (isPending) return <Loading className="h-screen bg-bg" />;
  // Ohne Sitzung nichts zeigen, die Weiterleitung zur Anmeldung läuft
  if (!session) return null;

  return (
    <FilterContext.Provider value={{ filters, setFilters }}>
      <div className="flex max-md:flex-col h-dvh overflow-hidden bg-bg">
        <Rail />
        <main className="flex-1 overflow-y-auto flex flex-col min-w-0 min-h-0">
          <Topbar filters={filters} setFilters={setFilters} />
          {/* Der Chat füllt den Platz bis zum Rand und scrollt selbst */}
          <div className={location.pathname === '/chat' ? 'flex-1 min-h-0 flex' : 'p-4 md:px-8 md:py-6 flex-1'}>
            <Outlet />
          </div>
        </main>
        <TabBar />
      </div>
    </FilterContext.Provider>
  );
}
