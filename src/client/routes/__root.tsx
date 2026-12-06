import { createRootRoute, Outlet, useLocation, useNavigate } from '@tanstack/react-router';
import { useEffect, useCallback } from 'react';
import { useUrlState, validateGlobalSearch } from '../lib/urlState';
import { Sidebar } from '../components/layout/Sidebar';
import { Topbar } from '../components/layout/Topbar';
import { FilterContext, type FilterState } from '../lib/filterContext';
import { useSession } from '../lib/auth';
import { SidebarProvider } from '../lib/sidebarContext';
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
    <SidebarProvider>
      <FilterContext.Provider value={{ filters, setFilters }}>
        <div className="flex h-dvh overflow-hidden bg-bg">
          <Sidebar />
          <main className="flex-1 overflow-y-auto flex flex-col min-w-0">
            <Topbar filters={filters} setFilters={setFilters} />
            <div className="p-4 md:p-6 flex-1">
              <Outlet />
            </div>
          </main>
        </div>
      </FilterContext.Provider>
    </SidebarProvider>
  );
}
