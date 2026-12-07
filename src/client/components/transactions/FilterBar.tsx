import { useEffect, useRef, useState } from 'react';
import { Search, SlidersHorizontal, X, Download } from 'lucide-react';
import { TX_FILTER_DEFAULTS, type TxFilterState } from '../../lib/urlState';
import { CATEGORY_SOURCE_LABELS } from '../../lib/labels';

interface FilterBarProps {
  value: TxFilterState;
  onChange: (patch: Partial<TxFilterState>) => void;
  categories: string[];
  exportHref: string;
}

// Eine Höhe für Felder und Knöpfe der Leiste, auch am Handy, wo Felder größere Schrift haben
const selectCls = 'h-[38px] bg-surface border border-border text-text font-body text-[13px] px-3 rounded-xl outline-hidden focus:border-accent focus:ring-1 focus:ring-accent/20 shadow-soft cursor-pointer transition-colors';
const inputCls = 'h-[38px] bg-surface border border-border text-text font-body text-[13px] px-3 rounded-xl outline-hidden focus:border-accent focus:ring-1 focus:ring-accent/20 shadow-soft transition-colors';
const toolCls = 'h-[38px] flex items-center gap-1.5 px-3 rounded-xl text-[13px] border transition-colors cursor-pointer';
const phoneSelectCls = 'max-sm:order-3 max-sm:mt-2 max-sm:basis-0 max-sm:min-w-0 flex-1 md:flex-none';

/** Debounced Texteingabe, die externe Änderungen (z. B. „Filter zurücksetzen“) übernimmt. */
export function DebouncedInput({ value, onCommit, ...props }: { value: string; onCommit: (v: string) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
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
  const anyActive = (Object.keys(TX_FILTER_DEFAULTS) as (keyof TxFilterState)[]).some(k => value[k] !== TX_FILTER_DEFAULTS[k]);

  return (
    <div className="mb-4 space-y-2">
      {/*
        Am Handy zwei Zeilen: Suche mit den Knöpfen (nur Symbole), darunter die beiden Auswahlfelder nebeneinander.
        Die Reihenfolge im Dokument bleibt die der breiten Ansicht; `order` und der Umbruch stellen sie um.
      */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0 sm:gap-y-2">
        <div className="relative max-sm:order-1 flex-1 basis-28 min-w-0 sm:flex-none sm:w-full md:w-auto md:flex-1 md:max-w-[340px]">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-3" />
          <DebouncedInput
            type="search"
            value={value.search}
            onCommit={(v) => onChange({ search: v })}
            placeholder="Empfänger, Zweck, IBAN, Notiz…"
            aria-label="Buchungen durchsuchen"
            className={`${inputCls} pl-9 w-full`}
          />
        </div>
        <span className="sm:hidden order-2 basis-full h-0" aria-hidden="true" />
        <select value={value.direction} onChange={(e) => onChange({ direction: e.target.value })} aria-label="Richtung" className={`${selectCls} ${phoneSelectCls}`}>
          <option value="">Ein- und Ausgaben</option>
          <option value="credit">Nur Einnahmen</option>
          <option value="debit">Nur Ausgaben</option>
        </select>
        <select value={value.category} onChange={(e) => onChange({ category: e.target.value })} aria-label="Kategorie" className={`${selectCls} ${phoneSelectCls}`}>
          <option value="">Alle Kategorien</option>
          {categories.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <button
          onClick={() => setShowAdvanced(s => !s)}
          aria-expanded={showAdvanced}
          className={`max-sm:order-1 ${toolCls} ${advancedActive ? 'border-border-2 text-text bg-surface-2' : 'border-border text-text-2 bg-surface hover:bg-surface-2'}`}
        >
          <SlidersHorizontal size={14} /> <span className="max-sm:sr-only">Mehr Filter</span>
        </button>
        {anyActive && (
          <button onClick={() => onChange({ ...TX_FILTER_DEFAULTS })} className="max-sm:order-1 flex items-center gap-1 px-2 h-[38px] text-[12px] text-text-3 hover:text-text-2 cursor-pointer">
            <X size={13} /> <span className="max-sm:sr-only">Zurücksetzen</span>
          </button>
        )}
        <a
          href={exportHref}
          className={`max-sm:order-1 sm:ml-auto ${toolCls} border-border text-text-2 bg-surface hover:bg-surface-2`}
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
          {/* Am Handy eine eigene Zeile für den Betrag, darunter die beiden Auswahlfelder nebeneinander */}
          <div className="flex items-center gap-1.5 max-sm:w-full">
            <span className="text-[12px] text-text-3">Betrag</span>
            <DebouncedInput value={value.min} onCommit={(v) => onChange({ min: v })} inputMode="decimal" placeholder="von €" aria-label="Betrag von" className={`${inputCls} w-24 max-sm:flex-1 max-sm:min-w-0`} />
            <span className="text-text-3">–</span>
            <DebouncedInput value={value.max} onCommit={(v) => onChange({ max: v })} inputMode="decimal" placeholder="bis €" aria-label="Betrag bis" className={`${inputCls} w-24 max-sm:flex-1 max-sm:min-w-0`} />
          </div>
          <select value={value.source} onChange={(e) => onChange({ source: e.target.value })} className={`${selectCls} max-sm:flex-1 max-sm:basis-0 max-sm:min-w-0`} title="Wer hat die Kategorie gesetzt?">
            <option value="">Kategorie von allen</option>
            {['user', 'ai', 'rule', 'none'].map(k => <option key={k} value={k}>{CATEGORY_SOURCE_LABELS[k]}</option>)}
          </select>
          <select value={value.transfer} onChange={(e) => onChange({ transfer: e.target.value })} className={`${selectCls} max-sm:flex-1 max-sm:basis-0 max-sm:min-w-0`}>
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
