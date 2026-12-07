import { useMemo, useRef, useState } from 'react';
import { Calendar, ChevronDown, ChevronLeft, ChevronRight, X, ArrowRight } from 'lucide-react';
import type { FilterState } from '../../lib/filterContext';
import { useMonthlyAnalysis } from '../../api/hooks';
import { MONTHS_SHORT, fmtDate } from '../../lib/format';
import { useClickOutside } from '../../lib/useClickOutside';
import { pickerButtonCls, pickerMenuCls } from './pickerStyles';

const RANGE_PRESETS = [
  { label: 'Letzte 30 Tage', days: 30 },
  { label: 'Letzte 90 Tage', days: 90 },
  { label: 'Letzte 6 Monate', days: 182 },
  { label: 'Letztes Jahr', days: 365 },
];

const chipCls = (active: boolean) =>
  `shrink-0 px-3 py-1.5 rounded-lg text-[12px] font-semibold transition-all cursor-pointer ${active ? 'bg-accent text-on-accent shadow-xs' : 'text-text-3 hover:text-text hover:bg-surface-2'}`;
const stepCls = 'w-8 h-8 max-sm:hidden grid place-items-center rounded-full text-text-2 hover:text-text hover:bg-surface transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-default disabled:hover:bg-transparent';
const dateCls = 'w-full px-2.5 py-2 rounded-lg bg-surface-2 border border-border text-[12px] text-text outline-hidden focus:border-accent transition-colors';

export function PeriodPicker({ filters, setFilters }: { filters: FilterState; setFilters: (f: FilterState) => void }) {
  const { data: monthly = [] } = useMonthlyAnalysis(filters.account);
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'quick' | 'range'>('quick');
  const [browseYear, setBrowseYear] = useState('');
  const [rangeFrom, setRangeFrom] = useState('');
  const [rangeTo, setRangeTo] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  const [menuTop, setMenuTop] = useState(56);
  useClickOutside(ref, () => setOpen(false), open);

  // Jahre und Monate, für die es Buchungen gibt
  const monthsByYear = useMemo(() => {
    const out: Record<string, number[]> = {};
    for (const { month } of monthly) {
      if (!month) continue;
      (out[month.slice(0, 4)] ??= []).push(parseInt(month.slice(5, 7)));
    }
    return out;
  }, [monthly]);
  const years = Object.keys(monthsByYear).sort();

  const hasFilter = !!(filters.year || filters.month || filters.dateFrom);
  const label = filters.dateFrom && filters.dateTo
    ? `${fmtDate(filters.dateFrom, true)} – ${fmtDate(filters.dateTo, true)}`
    : filters.year && filters.month ? `${MONTHS_SHORT[parseInt(filters.month) - 1]} ${filters.year}`
    : filters.year || 'Zeitraum';
  // Am Handy ohne Jahr: „01.01.–31.12.“
  const shortLabel = filters.dateFrom && filters.dateTo
    ? `${filters.dateFrom.slice(8, 10)}.${filters.dateFrom.slice(5, 7)}.–${filters.dateTo.slice(8, 10)}.${filters.dateTo.slice(5, 7)}.`
    : label;

  const set = (patch: Partial<FilterState>) => setFilters({ ...filters, year: '', month: '', dateFrom: undefined, dateTo: undefined, ...patch });

  function toggle() {
    if (!open) {
      // Beim Öffnen den aktuellen Filter übernehmen
      setMode(filters.dateFrom ? 'range' : 'quick');
      setRangeFrom(filters.dateFrom || '');
      setRangeTo(filters.dateTo || '');
      setBrowseYear(filters.year || years[years.length - 1] || '');
      // Am Handy liegt das Menü über die ganze Breite unter dem Knopf, wo immer der gerade steht
      setMenuTop((ref.current?.getBoundingClientRect().bottom ?? 50) + 6);
    }
    setOpen(!open);
  }

  // Ist ein Monat gewählt, blättern die Pfeile durch die Monate mit Buchungen
  const allMonths = useMemo(() => monthly.map(r => r.month).filter((m): m is string => !!m).sort(), [monthly]);
  const currentMonth = filters.year && filters.month ? `${filters.year}-${filters.month.padStart(2, '0')}` : '';
  const prevMonth = currentMonth ? allMonths.filter(m => m < currentMonth).pop() : undefined;
  const nextMonth = currentMonth ? allMonths.find(m => m > currentMonth) : undefined;
  const goMonth = (m?: string) => { if (m) set({ year: m.slice(0, 4), month: String(parseInt(m.slice(5, 7))) }); };

  function applyRange() {
    if (!rangeFrom || !rangeTo) return;
    set({ dateFrom: rangeFrom, dateTo: rangeTo });
    setOpen(false);
  }

  return (
    <div className="relative flex items-center gap-0.5" ref={ref}>
      {currentMonth && (
        <button onClick={() => goMonth(prevMonth)} disabled={!prevMonth} aria-label="Vorheriger Monat" className={stepCls}>
          <ChevronLeft size={16} />
        </button>
      )}
      <button onClick={toggle} className={pickerButtonCls(hasFilter)}>
        <Calendar size={13} className={'text-text-3 group-hover:text-text-2'} />
        {/* Am Handy ohne Filter nur das Symbol, mit Filter die kurze Form */}
        <span className="max-w-[140px] truncate max-sm:sr-only">{label}</span>
        {hasFilter && <span className="sm:hidden max-w-[112px] truncate" aria-hidden="true">{shortLabel}</span>}
        {hasFilter ? (
          <span
            role="button"
            aria-label="Zeitraum zurücksetzen"
            onClick={(e) => { e.stopPropagation(); set({}); }}
            className="ml-0.5 rounded-full p-0.5 hover:bg-accent/20 transition-colors"
          >
            <X size={11} />
          </span>
        ) : (
          <ChevronDown size={12} className={`transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
        )}
      </button>
      {currentMonth && (
        <button onClick={() => goMonth(nextMonth)} disabled={!nextMonth} aria-label="Nächster Monat" className={stepCls}>
          <ChevronRight size={16} />
        </button>
      )}

      {open && (
        <div className={`${pickerMenuCls} w-[320px] max-sm:fixed max-sm:inset-x-3 max-sm:top-(--menu-top) max-sm:w-auto`} style={{ '--menu-top': `${menuTop}px` } as React.CSSProperties}>
          <div className="flex border-b border-border">
            {(['quick', 'range'] as const).map(m => (
              <button
                key={m}
                onClick={() => setMode(m)}
                className={`flex-1 py-2.5 text-[12px] font-semibold transition-colors cursor-pointer ${mode === m ? 'text-accent border-b-2 border-accent' : 'text-text-3 hover:text-text'}`}
              >
                {m === 'quick' ? 'Monat / Jahr' : 'Zeitraum'}
              </button>
            ))}
          </div>

          {mode === 'quick' ? (
            <>
              <div className="flex gap-1 px-3 pt-3 pb-2 overflow-x-auto no-scrollbar">
                <button onClick={() => { set({}); setOpen(false); }} className={chipCls(!filters.year && !filters.dateFrom)}>Alle</button>
                {years.map(y => (
                  <button key={y} onClick={() => { setBrowseYear(y); set({ year: y }); }} className={chipCls(browseYear === y && !!filters.year)}>{y}</button>
                ))}
              </div>
              <div className="h-px bg-border mx-3" />
              <div className="p-3 grid grid-cols-4 gap-1.5">
                {MONTHS_SHORT.map((name, i) => {
                  const m = i + 1;
                  const available = (monthsByYear[browseYear] || []).includes(m);
                  const active = filters.year === browseYear && filters.month === String(m);
                  return (
                    <button
                      key={m}
                      disabled={!available}
                      onClick={() => { set({ year: browseYear, month: String(m) }); setOpen(false); }}
                      className={`py-2 rounded-lg text-[12px] font-medium transition-all cursor-pointer ${
                        active ? 'bg-accent text-on-accent shadow-xs font-semibold'
                          : available ? 'text-text-2 hover:bg-accent/8 hover:text-accent'
                          : 'text-text-3/30 cursor-not-allowed'
                      }`}
                    >
                      {name}
                    </button>
                  );
                })}
              </div>
              {filters.year && filters.month && (
                <div className="border-t border-border mx-3 py-2.5">
                  <button
                    onClick={() => { setFilters({ ...filters, month: '' }); setOpen(false); }}
                    className="w-full text-center py-1.5 rounded-lg text-[12px] font-medium text-accent hover:bg-accent/8 transition-colors cursor-pointer"
                  >
                    Ganzes Jahr {browseYear} anzeigen
                  </button>
                </div>
              )}
            </>
          ) : (
            <div className="p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <label className="flex-1 block">
                  <span className="block text-[10px] font-semibold text-text-3 mb-1">Von</span>
                  <input type="date" value={rangeFrom} onChange={(e) => setRangeFrom(e.target.value)} className={dateCls} />
                </label>
                <ArrowRight size={14} className="hidden sm:block text-text-3 mt-4 shrink-0" />
                <label className="flex-1 block">
                  <span className="block text-[10px] font-semibold text-text-3 mb-1">Bis</span>
                  <input type="date" value={rangeTo} onChange={(e) => setRangeTo(e.target.value)} className={dateCls} />
                </label>
              </div>
              <div className="flex gap-1.5 flex-wrap">
                {RANGE_PRESETS.map(p => {
                  const from = new Date();
                  from.setDate(from.getDate() - p.days);
                  const fromStr = from.toISOString().slice(0, 10);
                  const toStr = new Date().toISOString().slice(0, 10);
                  const active = rangeFrom === fromStr && rangeTo === toStr;
                  return (
                    <button
                      key={p.days}
                      onClick={() => { setRangeFrom(fromStr); setRangeTo(toStr); }}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${active ? 'bg-accent/10 text-accent' : 'bg-surface-2 text-text-3 hover:text-text'}`}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>
              <button
                onClick={applyRange}
                disabled={!rangeFrom || !rangeTo}
                className="w-full py-2 rounded-lg text-[12px] font-semibold bg-accent text-on-accent hover:bg-accent-2 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                Anwenden
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
