import { useEffect, useRef, useState } from 'react';
import { Search, SlidersHorizontal, X, Download } from 'lucide-react';

export type TxFilterState = {
  search: string;
  direction: string;
  category: string;
  counterparty: string;
  min: string;
  max: string;
  source: string;
  transfer: string;
  /** Nur Buchungen aus einem bestimmten Import (Link aus dem Import-Verlauf) */
  import_id: string;
  sort: string;
  order: string;
};

export const TX_FILTER_DEFAULTS: TxFilterState = {
  search: '', direction: '', category: '', counterparty: '', min: '', max: '', source: '', transfer: '', import_id: '', sort: 'date', order: 'desc',
};

interface FilterBarProps {
  value: TxFilterState;
  onChange: (patch: Partial<TxFilterState>) => void;
  categories: string[];
  exportHref: string;
}

const selectCls = 'bg-surface border border-border text-text font-body text-[13px] px-3 py-2 rounded-xl outline-hidden focus:border-accent focus:ring-1 focus:ring-accent/20 shadow-soft cursor-pointer transition-colors';
const inputCls = 'bg-surface border border-border text-text font-body text-[13px] px-3 py-2 rounded-xl outline-hidden focus:border-accent focus:ring-1 focus:ring-accent/20 shadow-soft transition-colors';

/** Debounced Texteingabe, die externe Änderungen (z. B. „Filter zurücksetzen“) übernimmt. */
function DebouncedInput({ value, onCommit, ...props }: { value: string; onCommit: (v: string) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const [local, setLocal] = useState(value);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const committed = useRef(value);
  useEffect(() => {
    // Nur Änderungen von außen übernehmen (z. B. „Filter zurücksetzen“). Dann gilt auch eine noch
    // ausstehende Eingabe nicht mehr, sonst käme der alte Text nach 300 ms zurück.
    if (value === committed.current) return;
    committed.current = value;
    clearTimeout(timer.current);
    setLocal(value);
  }, [value]);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <input
      {...props}
      value={local}
      onChange={(e) => {
        const v = e.target.value;
        setLocal(v);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => { committed.current = v; onCommit(v); }, 300);
      }}
    />
  );
}

export function FilterBar({ value, onChange, categories, exportHref }: FilterBarProps) {
  const advancedActive = !!(value.min || value.max || value.source || value.transfer);
  const [showAdvanced, setShowAdvanced] = useState(advancedActive);
  const anyActive = Object.entries(value).some(([k, v]) => v !== (TX_FILTER_DEFAULTS as any)[k]);

  return (
    <div className="mb-4 space-y-2">
      <div className="flex gap-2 items-center flex-wrap">
        <div className="relative w-full md:w-auto md:flex-1 md:max-w-[340px]">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-3" />
          <DebouncedInput
            type="search"
            value={value.search}
            onCommit={(v) => onChange({ search: v })}
            placeholder="Empfänger, Zweck, IBAN, Notiz…"
            className={`${inputCls} pl-9 w-full`}
          />
        </div>
        <select value={value.direction} onChange={(e) => onChange({ direction: e.target.value })} className={`${selectCls} flex-1 md:flex-none`}>
          <option value="">Ein- & Ausgaben</option>
          <option value="credit">Nur Einnahmen</option>
          <option value="debit">Nur Ausgaben</option>
        </select>
        <select value={value.category} onChange={(e) => onChange({ category: e.target.value })} className={`${selectCls} flex-1 md:flex-none`}>
          <option value="">Alle Kategorien</option>
          {categories.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <button
          onClick={() => setShowAdvanced(s => !s)}
          className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-[13px] border transition-colors ${advancedActive ? 'border-accent/40 text-accent bg-accent/5' : 'border-border text-text-2 bg-surface hover:bg-surface-2'}`}
        >
          <SlidersHorizontal size={14} /> Mehr Filter
        </button>
        {anyActive && (
          <button onClick={() => onChange({ ...TX_FILTER_DEFAULTS })} className="flex items-center gap-1 px-2 py-2 text-[12px] text-text-3 hover:text-text-2">
            <X size={13} /> Zurücksetzen
          </button>
        )}
        <a
          href={exportHref}
          className="ml-auto flex items-center gap-1.5 px-3 py-2 rounded-xl text-[13px] border border-border text-text-2 bg-surface hover:bg-surface-2"
          title="Gefilterte Buchungen als CSV herunterladen"
        >
          <Download size={14} /> CSV
        </a>
      </div>

      {value.counterparty && (
        <div className="flex items-center gap-2 text-[12px]">
          <span className="text-text-3">Empfänger:</span>
          <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-accent/8 text-accent font-medium">
            {value.counterparty}
            <button onClick={() => onChange({ counterparty: '' })} aria-label="Empfänger-Filter entfernen"><X size={12} /></button>
          </span>
        </div>
      )}

      {showAdvanced && (
        <div className="flex gap-2 items-center flex-wrap">
          <div className="flex items-center gap-1.5">
            <span className="text-[12px] text-text-3">Betrag</span>
            <DebouncedInput value={value.min} onCommit={(v) => onChange({ min: v })} inputMode="decimal" placeholder="von €" className={`${inputCls} w-24`} />
            <span className="text-text-3">–</span>
            <DebouncedInput value={value.max} onCommit={(v) => onChange({ max: v })} inputMode="decimal" placeholder="bis €" className={`${inputCls} w-24`} />
          </div>
          <select value={value.source} onChange={(e) => onChange({ source: e.target.value })} className={selectCls} title="Wer hat die Kategorie gesetzt?">
            <option value="">Kategorie von allen</option>
            <option value="user">Von dir gesetzt</option>
            <option value="ai">Von der KI</option>
            <option value="rule">Durch Regel</option>
            <option value="none">Unbestimmt</option>
          </select>
          <select value={value.transfer} onChange={(e) => onChange({ transfer: e.target.value })} className={selectCls}>
            <option value="">Mit Umbuchungen</option>
            <option value="exclude">Ohne Umbuchungen</option>
            <option value="only">Nur Umbuchungen</option>
            <option value="open">Umbuchungen ohne Gegenkonto</option>
          </select>
        </div>
      )}
    </div>
  );
}
