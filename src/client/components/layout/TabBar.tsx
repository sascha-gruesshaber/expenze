import { useEffect, useState } from 'react';
import { Link, useLocation } from '@tanstack/react-router';
import { LogOut, MoreHorizontal } from 'lucide-react';
import { useSession } from '../../lib/auth';
import { keepGlobalSearch } from '../../lib/urlState';
import { Modal, ModalBody } from '../ui/Modal';
import { TAB_ITEMS, MORE_ITEMS, activeNav } from './nav';
import { useNavBadges } from './useNavBadges';
import { signOut } from './Rail';

const tabCls = (active: boolean) =>
  `relative flex-1 min-w-0 flex flex-col items-center gap-0.5 py-1.5 rounded-xl text-[10.5px] font-medium transition-colors cursor-pointer ${
    active ? 'bg-surface text-text' : 'text-text-3'
  }`;

/** Tab-Leiste am Handy: vier Hauptseiten und „Mehr“ für den Rest. */
export function TabBar() {
  const { pathname } = useLocation();
  const active = activeNav(pathname);
  const badges = useNavBadges();
  const { data: session } = useSession();
  const [more, setMore] = useState(false);
  const inMore = MORE_ITEMS.some((i) => i.to === active);
  const waiting = MORE_ITEMS.reduce((s, i) => s + (badges[i.to]?.count ?? 0), 0);
  const busy = MORE_ITEMS.some((i) => badges[i.to]?.busy);

  useEffect(() => setMore(false), [pathname]);

  return (
    <>
      <nav aria-label="Hauptnavigation" className="md:hidden shrink-0 flex gap-1 px-2 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] bg-bg border-t border-border">
        {TAB_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = active === item.to;
          return (
            <Link key={item.to} to={item.to} search={keepGlobalSearch} aria-current={isActive ? 'page' : undefined} className={tabCls(isActive)}>
              <Icon size={20} strokeWidth={1.75} />
              <span className="truncate max-w-full">{'tab' in item ? item.tab : item.label}</span>
            </Link>
          );
        })}
        <button onClick={() => setMore(true)} aria-haspopup="dialog" aria-expanded={more} className={tabCls(inMore)}>
          <MoreHorizontal size={20} strokeWidth={1.75} />
          <span>Mehr</span>
          {waiting > 0 ? (
            <span className="absolute top-0.5 left-1/2 ml-1.5 min-w-4 h-4 px-1 rounded-full bg-accent text-on-accent text-[10px] font-semibold flex items-center justify-center">{waiting}</span>
          ) : busy ? (
            <span className="absolute top-1.5 left-1/2 ml-2.5 w-2 h-2 rounded-full bg-accent animate-pulse" title="Läuft" />
          ) : null}
        </button>
      </nav>

      {more && (
        <Modal onClose={() => setMore(false)} label="Mehr" size="sm">
          <ModalBody className="py-3">
            {MORE_ITEMS.map((item) => {
              const Icon = item.icon;
              const badge = badges[item.to];
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  search={keepGlobalSearch}
                  onClick={() => setMore(false)}
                  aria-current={active === item.to ? 'page' : undefined}
                  className={`flex items-center gap-3.5 h-12 px-3 rounded-xl text-[15px] font-medium ${active === item.to ? 'bg-surface-2 text-text' : 'text-text'}`}
                >
                  <Icon size={20} strokeWidth={1.75} className="text-text-2 shrink-0" />
                  <span className="flex-1">{item.label}</span>
                  {badge && badge.count > 0 && (
                    <span className="min-w-5 h-5 px-1.5 rounded-full bg-accent text-on-accent text-[11px] font-semibold flex items-center justify-center">{badge.count}</span>
                  )}
                  {badge && !badge.count && badge.busy && <span className="w-2 h-2 rounded-full bg-accent animate-pulse" title="Läuft" />}
                </Link>
              );
            })}
            <div className="h-px bg-border my-2" />
            <button onClick={signOut} className="w-full flex items-center gap-3.5 h-12 px-3 rounded-xl text-[15px] font-medium text-text cursor-pointer">
              <LogOut size={20} strokeWidth={1.75} className="text-text-2 shrink-0" />
              <span className="flex-1 text-left">Abmelden</span>
              {session && <span className="text-[12px] text-text-3 truncate max-w-[45%]">{session.user.email}</span>}
            </button>
          </ModalBody>
        </Modal>
      )}
    </>
  );
}
