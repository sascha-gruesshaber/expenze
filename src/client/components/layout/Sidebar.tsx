import { useEffect } from 'react';
import { Link, useLocation } from '@tanstack/react-router';
import { LogOut, PanelLeftClose, PanelLeft, X } from 'lucide-react';
import { useSummary, useImportJobs, useSuggestions } from '../../api/hooks';
import { fmtDate } from '../../lib/format';
import { useSession, authClient } from '../../lib/auth';
import { useSidebar } from '../../lib/sidebarContext';
import { keepGlobalSearch } from '../../lib/urlState';
import { NAV_SECTIONS, activeNav } from './nav';

export function Sidebar() {
  const location = useLocation();
  const { data: summary } = useSummary();
  const stats = summary?.stats;
  const { data: session } = useSession();
  const { collapsed, mobileOpen, toggle, setMobileOpen } = useSidebar();
  const { data: importJobs } = useImportJobs();
  const { data: suggestions } = useSuggestions();
  const compact = collapsed && !mobileOpen;
  const active = activeNav(location.pathname);
  // Zähler für Dinge, die auf dich warten
  const badges: Record<string, { count: number; busy?: boolean }> = {
    '/import': { count: importJobs?.attention ?? 0, busy: (importJobs?.active ?? 0) > 0 },
    '/review': { count: suggestions?.items.length ?? 0, busy: !!suggestions?.run?.running },
  };

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname, setMobileOpen]);

  const sidebarContent = (
    <aside className={`shrink-0 bg-surface border-r border-border flex flex-col h-full transition-[width] duration-200 ease-in-out ${compact ? 'w-[68px]' : 'w-[240px]'}`}>
      <div className={`pt-7 pb-6 ${compact ? 'px-0 flex justify-center' : 'px-6'}`}>
        <div className="font-heading font-extrabold text-xl tracking-tight text-text">
          {compact ? <span className="text-accent">z</span> : <>expen<span className="text-accent">z</span>e</>}
        </div>
        {!compact && <div className="text-[11px] text-text-3 mt-0.5 font-medium">Deine Finanzen im Blick</div>}
      </div>

      <nav className="px-2 flex-1 min-h-0 overflow-y-auto">
        {NAV_SECTIONS.map((section, idx) => (
          <div key={section.label} className={idx > 0 ? 'mt-4' : ''}>
            {compact ? (
              <div className="h-px bg-border mx-2 mb-2" />
            ) : (
              <div className="px-3 pb-1.5 pt-1">
                <span className="text-[10px] font-semibold text-text-3 uppercase tracking-wider">{section.label}</span>
              </div>
            )}
            {section.items.map((item) => {
              const isActive = active === item.to;
              const Icon = item.icon;
              const badge = badges[item.to];
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  search={keepGlobalSearch}
                  title={compact ? item.label : undefined}
                  className={`relative flex items-center rounded-lg text-[13px] font-medium transition-all cursor-pointer mb-0.5 ${
                    compact ? 'justify-center px-0 py-2.5 mx-1' : 'gap-3 px-3 py-2.5'
                  } ${isActive ? 'text-accent bg-accent/8' : 'text-text-2 hover:text-text hover:bg-surface-2'}`}
                >
                  <Icon size={18} strokeWidth={isActive ? 2 : 1.5} className="shrink-0" />
                  {!compact && <span className="flex-1">{item.label}</span>}
                  {badge && badge.count > 0 && (
                    <span className={`${compact ? 'absolute top-1 right-1' : ''} min-w-[18px] h-[18px] px-1 rounded-full bg-exp-blue text-white text-[10px] font-semibold flex items-center justify-center`}>
                      {badge.count}
                    </span>
                  )}
                  {badge && !badge.count && badge.busy && (
                    <span className={`${compact ? 'absolute top-1.5 right-1.5' : ''} w-2 h-2 rounded-full bg-accent animate-pulse`} title="Läuft" />
                  )}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>

      {!compact && (
        <div className="px-6 py-5 border-t border-border">
          {stats ? (
            <div className="text-[12px] text-text-3 leading-relaxed">
              <span className="text-text font-medium">{Number(stats.total_transactions).toLocaleString('de-DE')}</span> Buchungen ohne Umbuchungen
              <br />
              <span className="text-text-2">{fmtDate(stats.earliest)} – {fmtDate(stats.latest)}</span>
            </div>
          ) : (
            <div className="text-[12px] text-text-3">Noch keine Buchungen</div>
          )}
        </div>
      )}

      <div className="border-t border-border">
        {session && !compact && (
          <div className="px-3 pt-3 pb-1 flex items-center justify-between gap-2">
            <div className="text-[12px] text-text-2 truncate">{session.user.email}</div>
            <button
              onClick={() => authClient.signOut().then(() => { window.location.href = '/login'; })}
              className="text-text-3 hover:text-text transition-colors shrink-0 cursor-pointer"
              title="Abmelden"
              aria-label="Abmelden"
            >
              <LogOut size={15} strokeWidth={1.5} />
            </button>
          </div>
        )}

        <div className={`py-2 ${compact ? 'px-2' : 'px-3'}`}>
          {mobileOpen ? (
            <button
              onClick={() => setMobileOpen(false)}
              className="flex items-center gap-3 px-3 py-2.5 rounded-lg text-[13px] font-medium text-text-3 hover:text-text hover:bg-surface-2 transition-all cursor-pointer w-full"
            >
              <X size={18} strokeWidth={1.5} />
              Schließen
            </button>
          ) : (
            <button
              onClick={toggle}
              title={collapsed ? 'Seitenleiste einblenden' : 'Seitenleiste ausblenden'}
              className={`flex items-center rounded-lg text-[13px] font-medium text-text-3 hover:text-text hover:bg-surface-2 transition-all cursor-pointer w-full py-2.5 ${
                collapsed ? 'justify-center px-0' : 'gap-3 px-3'
              }`}
            >
              {collapsed ? <PanelLeft size={18} strokeWidth={1.5} /> : <><PanelLeftClose size={18} strokeWidth={1.5} /> Einklappen</>}
            </button>
          )}
        </div>
      </div>
    </aside>
  );

  return (
    <>
      <div className="hidden md:flex h-full">{sidebarContent}</div>
      {mobileOpen && (
        <div className="md:hidden fixed inset-0 z-50 flex">
          <div className="absolute inset-0 bg-black/40 backdrop-blur-xs animate-fade-in" onClick={() => setMobileOpen(false)} />
          <div className="relative z-10 animate-slide-in-left">{sidebarContent}</div>
        </div>
      )}
    </>
  );
}
