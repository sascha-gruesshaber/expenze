import { useState, useEffect } from 'react';
import { useCategoryList, useRulePreview } from '../../api/hooks';

interface RuleFormProps {
  initial?: {
    category: string;
    pattern: string;
    match_field: string;
    match_type: string;
    priority: number;
  };
  onSubmit: (data: { category: string; pattern: string; match_field: string; match_type: string; priority: number }) => void;
  onCancel: () => void;
}

/** Zeigt live, welche Buchungen die Regel treffen würde. */
function RulePreviewHint({ pattern, matchField, matchType, category }: { pattern: string; matchField: string; matchType: string; category: string }) {
  const [debounced, setDebounced] = useState(pattern);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(pattern), 400);
    return () => clearTimeout(t);
  }, [pattern]);
  const { data, isFetching } = useRulePreview({ pattern: debounced.trim(), match_field: matchField, match_type: matchType, category });
  if (!debounced.trim()) return null;
  if (!data) return isFetching ? <div className="text-[11px] text-text-3 mt-2">Prüfe Treffer…</div> : null;
  return (
    <div className="mt-2 rounded-lg bg-surface-2/60 border border-border px-3 py-2 text-[11px] text-text-2">
      <div>
        Trifft <span className="font-semibold text-text">{data.matches}</span> bestehende Buchungen
        {category && data.differing > 0 && <>, davon <span className="font-semibold text-exp-amber">{data.differing}</span> mit anderer Kategorie</>}
        {data.locked > 0 && <> · {data.locked} festgeschrieben (bleiben unverändert)</>}
      </div>
      {data.samples.length > 0 && (
        <ul className="mt-1 space-y-0.5 text-text-3">
          {data.samples.slice(0, 4).map(s => (
            <li key={s.id} className="truncate">{s.bu_date} · {s.counterparty || s.description} · {s.category}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function RuleForm({ initial, onSubmit, onCancel }: RuleFormProps) {
  const [category, setCategory] = useState(initial?.category || '');
  const [customCategory, setCustomCategory] = useState('');
  const [isCustom, setIsCustom] = useState(false);
  const [pattern, setPattern] = useState(initial?.pattern || '');
  const [matchField, setMatchField] = useState(initial?.match_field || 'both');
  const [matchType, setMatchType] = useState(initial?.match_type || 'keyword');
  const [priority, setPriority] = useState(initial?.priority ?? 100);
  const [error, setError] = useState('');
  const { data: categories = [] } = useCategoryList();

  const effectiveCategory = isCustom ? customCategory : category;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveCategory.trim() || !pattern.trim()) {
      setError('Kategorie und Muster sind erforderlich');
      return;
    }
    if (matchType === 'regex') {
      try { new RegExp(pattern); } catch { setError('Ungültiger regulärer Ausdruck'); return; }
    }
    setError('');
    onSubmit({ category: effectiveCategory.trim(), pattern: pattern.trim(), match_field: matchField, match_type: matchType, priority });
  };

  const inputClass = 'w-full px-3 py-2 bg-surface-2 border border-border rounded-lg text-[13px] text-text outline-hidden focus:border-accent';
  const labelClass = 'block text-[11px] font-semibold text-text-3 uppercase tracking-wider mb-1.5';

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <p className="text-[12px] text-text-3">
        Regeln werden beim Import automatisch auf Transaktionen angewendet. Das Muster wird gegen das gewählte Feld geprüft.
      </p>

      {/* Kategorie */}
      <div>
        <label className={labelClass}>Kategorie</label>
        {isCustom ? (
          <div className="flex gap-2">
            <input
              value={customCategory}
              onChange={(e) => setCustomCategory(e.target.value)}
              className={inputClass}
              placeholder="Neue Kategorie eingeben..."
              autoFocus
            />
            <button
              type="button"
              onClick={() => { setIsCustom(false); setCustomCategory(''); }}
              className="px-3 py-2 text-[12px] text-text-3 hover:text-text bg-surface-2 border border-border rounded-lg hover:bg-surface-2/80 transition-colors whitespace-nowrap"
            >
              Abbrechen
            </button>
          </div>
        ) : (
          <select
            value={category}
            onChange={(e) => {
              if (e.target.value === '__new__') {
                setIsCustom(true);
              } else {
                setCategory(e.target.value);
              }
            }}
            className={inputClass}
          >
            {!category && <option value="">Kategorie wählen...</option>}
            {categories.map((c) => <option key={c} value={c}>{c}</option>)}
            <option value="__new__">+ Neue Kategorie...</option>
          </select>
        )}
      </div>

      {/* Typ & Feld VOR dem Muster */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label className={labelClass}>Typ</label>
          <select value={matchType} onChange={(e) => setMatchType(e.target.value)} className={inputClass}>
            <option value="keyword">Stichwort</option>
            <option value="exact">Exakt</option>
            <option value="regex">Regex</option>
          </select>
        </div>
        <div>
          <label className={labelClass}>Feld</label>
          <select value={matchField} onChange={(e) => setMatchField(e.target.value)} className={inputClass}>
            <option value="description">Beschreibung</option>
            <option value="counterparty">Empfänger</option>
            <option value="both">Beides</option>
            <option value="counterparty_iban">IBAN Gegenkonto (exakt)</option>
            <option value="creditor_id">Gläubiger-ID (exakt)</option>
          </select>
        </div>
        <div>
          <label className={labelClass}>Priorität</label>
          <input
            type="number"
            value={priority}
            min={0}
            onChange={(e) => { const n = parseInt(e.target.value); setPriority(Number.isNaN(n) ? 100 : Math.max(0, n)); }}
            className={inputClass}
          />
        </div>
      </div>

      {/* Muster */}
      <div>
        <label className={labelClass}>Muster</label>
        <input
          value={pattern}
          onChange={(e) => setPattern(e.target.value)}
          className={inputClass}
          placeholder={matchField === 'counterparty_iban' ? 'DE12 3456 …' : matchField === 'creditor_id' ? 'DE98ZZZ09999999999' : matchType === 'regex' ? 'z.B. REWE|LIDL|ALDI' : 'z.B. REWE'}
        />
        <p className="text-[11px] text-text-3 mt-1">
          {matchField === 'counterparty_iban' || matchField === 'creditor_id'
            ? 'Eindeutige Kennung — trifft genau diesen Zahlungspartner, unabhängig vom Text'
            : matchType === 'regex'
              ? 'Regulärer Ausdruck — mehrere Begriffe mit | trennen'
              : matchType === 'exact'
              ? 'Der ganze Text muss genau so lauten — Groß-/Kleinschreibung wird ignoriert'
              : 'Einfaches Stichwort — Groß-/Kleinschreibung wird ignoriert'}
        </p>
        <RulePreviewHint pattern={pattern} matchField={matchField} matchType={matchType} category={effectiveCategory} />
      </div>

      {error && <div className="text-[12px] text-exp-red">{error}</div>}
      <div className="flex gap-2 justify-end">
        <button type="button" onClick={onCancel} className="px-4 py-2 text-[13px] text-text-2 hover:text-text rounded-lg hover:bg-surface-2 transition-colors">
          Abbrechen
        </button>
        <button type="submit" className="px-4 py-2 text-[13px] font-medium text-white bg-accent rounded-lg hover:bg-accent/90 transition-colors">
          Speichern
        </button>
      </div>
    </form>
  );
}
