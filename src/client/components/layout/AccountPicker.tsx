import { useMemo, useRef, useState } from 'react';
import { ChevronDown, Landmark, FolderOpen } from 'lucide-react';
import type { FilterState } from '../../lib/filterContext';
import { useAccounts, useAccountGroups, type Account, type AccountGroup, type Zone } from '../../api/hooks';
import { zoneOf } from '../../lib/zones';
import { useClickOutside } from '../../lib/useClickOutside';
import { BankLogo } from '../BankLogo';
import { pickerButtonCls, pickerMenuCls } from './pickerStyles';

const ZONE_HEADINGS: Record<Zone, string> = {
  checking: 'Girokonten',
  savings: 'Sparkonten',
  investment: 'Depots',
  rental: 'Mietkonten',
};

/** `compact`: am Handy nur das Symbol zeigen, auch wenn ein Konto gewählt ist (neben einem gesetzten Zeitraum fehlt der Platz). */
export function AccountPicker({ filters, setFilters, compact = false }: { filters: FilterState; setFilters: (f: FilterState) => void; compact?: boolean }) {
  const { data: accounts = [] } = useAccounts();
  const { data: groups = [] } = useAccountGroups();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useClickOutside(ref, () => setOpen(false), open);

  // Konten ohne Auszüge haben keine eigenen Buchungen und lassen sich nicht filtern
  const filterable = accounts.filter(a => a.is_active !== false && !a.is_virtual);
  const sections = useMemo(() => {
    const out = (Object.keys(ZONE_HEADINGS) as Zone[]).map(zone => ({
      zone,
      groups: [] as AccountGroup[],
      accounts: [] as Account[],
    }));
    const byZone = Object.fromEntries(out.map(s => [s.zone, s])) as Record<Zone, (typeof out)[number]>;
    for (const g of groups) if (g.is_active) byZone[zoneOf(g.account_type)].groups.push(g);
    for (const a of filterable) if (!a.group_id) byZone[zoneOf(a.account_type)].accounts.push(a);
    return out.filter(s => s.groups.length || s.accounts.length);
  }, [groups, filterable]);

  if (filterable.length === 0) return null;

  const value = filters.account || '';
  const selected = value.startsWith('group:') ? groups.find(g => `group:${g.id}` === value) : accounts.find(a => String(a.id) === value);
  const label = value === '' ? 'Girokonten' : value === 'all' ? 'Alle Konten' : selected?.name ?? 'Konto';
  const selectedBank = selected && 'bank' in selected ? selected.bank : null;

  function select(v: string) {
    setFilters({ ...filters, account: v });
    setOpen(false);
  }

  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen(!open)} className={pickerButtonCls(value !== '')}>
        {selectedBank ? <BankLogo bank={selectedBank} size={16} /> : <Landmark size={13} className="text-text-3 group-hover:text-text-2" />}
        <span className={`max-w-[72px] sm:max-w-[100px] truncate ${value === '' || compact ? 'max-sm:sr-only' : ''}`}>{label}</span>
        <ChevronDown size={12} className={`transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className={`${pickerMenuCls} w-[280px] max-w-[calc(100vw-1.5rem)] max-h-[calc(100dvh-5rem)] overflow-y-auto`}>
          <div className="p-2">
            <AccountOption active={value === ''} onClick={() => select('')} label="Girokonten" sub="Standard-Ansicht" />
            <AccountOption active={value === 'all'} onClick={() => select('all')} label="Alle Konten" sub="Mit Sparkonten, Depots und Mietkonten" />
          </div>
          {sections.map(s => (
            <div key={s.zone} className="border-t border-border mx-2">
              <div className="px-1 pt-2.5 pb-1 text-[10px] font-semibold text-text-3">{ZONE_HEADINGS[s.zone]}</div>
              <div className="pb-2">
                {s.groups.map(g => (
                  <AccountOption key={`group-${g.id}`} active={value === `group:${g.id}`} onClick={() => select(`group:${g.id}`)}
                    label={g.name} sub={`Gruppe · ${g.accounts.length} Konten`} isGroup />
                ))}
                {s.accounts.map(a => (
                  <AccountOption key={a.id} active={value === String(a.id)} onClick={() => select(String(a.id))} label={a.name} sub={a.bank} bank={a.bank} />
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function AccountOption({ active, onClick, label, sub, bank, isGroup }: {
  active: boolean; onClick: () => void; label: string; sub: string; bank?: string; isGroup?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-left transition-all cursor-pointer ${active ? 'bg-accent/8 text-accent' : 'text-text-2 hover:bg-surface-2 hover:text-text'}`}
    >
      {bank ? (
        <BankLogo bank={bank} size={24} />
      ) : isGroup ? (
        <div className="w-6 h-6 rounded-lg bg-accent/10 flex items-center justify-center shrink-0"><FolderOpen size={12} className="text-accent" /></div>
      ) : (
        <div className={`w-2 h-2 rounded-full shrink-0 transition-colors ${active ? 'bg-accent' : 'bg-border-2'}`} />
      )}
      <div className="min-w-0">
        <div className={`text-[13px] font-medium truncate ${active ? 'text-accent' : ''}`}>{label}</div>
        <div className="text-[11px] text-text-3 truncate">{sub}</div>
      </div>
    </button>
  );
}
