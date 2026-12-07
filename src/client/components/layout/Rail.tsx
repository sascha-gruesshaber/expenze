import { Link, useLocation } from '@tanstack/react-router';
import { LogOut } from 'lucide-react';
import { useSummary } from '../../api/hooks';
import { fmtDate } from '../../lib/format';
import { useSession, authClient } from '../../lib/auth';
import { keepGlobalSearch } from '../../lib/urlState';
import { NAV_SECTIONS, activeNav, type NavItem } from './nav';
import { useNavBadges, type NavBadge } from './useNavBadges';

export const signOut = () => authClient.signOut().then(() => { window.location.href = '/login'; });

/** Leiste links ab Tablet-Breite: unter 1024 px nur Icons, darüber mit Beschriftung. */
export function Rail() {
  const { pathname } = useLocation();
  const active = activeNav(pathname);
  const badges = useNavBadges();
  const { data: summary } = useSummary();
  const { data: session } = useSession();
  const stats = summary?.stats;

  return (
    <aside className="hidden md:flex shrink-0 flex-col h-full w-16 lg:w-[216px] bg-sunk px-2 lg:px-3 pt-5 pb-3">
      <div className="font-heading font-bold text-[19px] text-text px-2.5 pb-5 max-lg:text-center max-lg:px-0" style={{ fontStretch: '125%' }}>
        <span className="lg:hidden" aria-hidden="true">e</span>
        <span className="max-lg:sr-only">expenze</span>
      </div>

      <nav aria-label="Hauptnavigation" className="flex-1 min-h-0 overflow-y-auto no-scrollbar flex flex-col">
        {NAV_SECTIONS.map((section, idx) => (
          <div key={section.label} role="group" aria-label={section.label} className={idx === NAV_SECTIONS.length - 1 ? 'mt-auto pt-3' : ''}>
            {idx > 0 && idx < NAV_SECTIONS.length - 1 && <div className="h-px bg-border mx-2.5 my-2.5" />}
            {section.items.map((item) => <RailLink key={item.to} item={item} active={active === item.to} badge={badges[item.to]} />)}
          </div>
        ))}
      </nav>

      <div className="mt-2 pt-3 border-t border-border">
        {stats && (
          <div className="max-lg:hidden px-2.5 pb-2.5 text-[12px] text-text-3 leading-relaxed">
            <span className="text-text-2 font-medium">{Number(stats.total_transactions).toLocaleString('de-DE')}</span> Buchungen ohne Umbuchungen
            <br />
            {fmtDate(stats.earliest)} – {fmtDate(stats.latest)}
          </div>
        )}
        <div className="flex items-center gap-2 px-2.5 max-lg:justify-center max-lg:px-0">
          {session && <div className="max-lg:hidden flex-1 min-w-0 text-[12px] text-text-2 truncate" title={session.user.email}>{session.user.email}</div>}
          <button onClick={signOut} title="Abmelden" aria-label="Abmelden" className="p-1.5 rounded-lg text-text-3 hover:text-text hover:bg-surface transition-colors cursor-pointer shrink-0">
            <LogOut size={16} strokeWidth={1.75} />
          </button>
        </div>
      </div>
    </aside>
  );
}

function RailLink({ item, active, badge }: { item: NavItem; active: boolean; badge?: NavBadge }) {
  const Icon = item.icon;
  return (
    <Link
      to={item.to}
      search={keepGlobalSearch}
      title={item.label}
      aria-current={active ? 'page' : undefined}
      className={`relative flex items-center gap-3 h-[38px] px-2.5 mb-0.5 rounded-[10px] text-[13.5px] font-medium transition-colors max-lg:justify-center max-lg:px-0 ${
        active ? 'bg-surface text-text' : 'text-text-2 hover:text-text hover:bg-surface/60'
      }`}
    >
      <Icon size={18} strokeWidth={1.75} className="shrink-0" />
      <span className="flex-1 max-lg:sr-only">{item.label}</span>
      {badge && badge.count > 0 && (
        <span className="min-w-[19px] h-[19px] px-1.5 rounded-full bg-accent text-on-accent text-[11px] font-semibold flex items-center justify-center max-lg:absolute max-lg:top-0.5 max-lg:right-1.5 max-lg:min-w-4 max-lg:h-4 max-lg:px-1 max-lg:text-[10px]">
          {badge.count}
        </span>
      )}
      {badge && !badge.count && badge.busy && (
        <span className="w-2 h-2 rounded-full bg-accent animate-pulse max-lg:absolute max-lg:top-1.5 max-lg:right-2.5" title="Läuft" />
      )}
    </Link>
  );
}
