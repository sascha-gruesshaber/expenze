import { useState, useEffect } from 'react';
import { useCategoryList, useRulePreview } from '../../api/hooks';
import { fmtDate } from '../../lib/format';
import { MATCH_FIELD_LABELS, MATCH_TYPE_LABELS, RULE_DIRECTION_LABELS } from '../../lib/labels';
import { Button } from '../ui/Button';
import { FieldLabel, inputCls } from '../ui/Field';

interface RuleFormProps {
  initial?: {
    category: string;
    pattern: string;
    match_field: string;
    match_type: string;
    priority: number;
    direction?: 'debit' | 'credit' | null;
  };
  onSubmit: (data: { category: string; pattern: string; match_field: string; match_type: string; priority: number; direction: 'debit' | 'credit' | null }) => void;
  onCancel: () => void;
}

/** Zeigt live, welche Buchungen die Regel treffen würde. */
function RulePreviewHint({ pattern, matchField, matchType, direction, category }: { pattern: string; matchField: string; matchType: string; direction: string; category: string }) {
  const [debounced, setDebounced] = useState(pattern);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(pattern), 400);
    return () => clearTimeout(t);
  }, [pattern]);
  const { data, isFetching } = useRulePreview({ pattern: debounced.trim(), match_field: matchField, match_type: matchType, direction: direction || null, category });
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
            <li key={s.id} className="truncate">{fmtDate(s.bu_date)} · {s.counterparty || s.description} · {s.category}</li>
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
  const [direction, setDirection] = useState<string>(initial?.direction || '');
  const [error, setError] = useState('');
  const { data: categories = [] } = useCategoryList();

  const effectiveCategory = isCustom ? customCategory : category;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveCategory.trim() || !pattern.trim()) {
      setError('Kategorie oder Muster fehlt');
      return;
    }
    if (matchType === 'regex') {
      try { new RegExp(pattern); } catch { setError('Ungültiger regulärer Ausdruck'); return; }
    }
    setError('');
    onSubmit({ category: effectiveCategory.trim(), pattern: pattern.trim(), match_field: matchField, match_type: matchType, priority, direction: direction === 'debit' || direction === 'credit' ? direction : null });
  };


  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <p className="text-[12px] text-text-3">
        Regeln gelten beim Import für neue Buchungen.
      </p>

      <div>
        <FieldLabel>Kategorie</FieldLabel>
        {isCustom ? (
          <div className="flex gap-2">
            <input
              value={customCategory}
              onChange={(e) => setCustomCategory(e.target.value)}
              className={inputCls}
              placeholder="Neue Kategorie eingeben…"
              autoFocus
            />
            <Button variant="secondary" onClick={() => { setIsCustom(false); setCustomCategory(''); }}>Abbrechen</Button>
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
            className={inputCls}
          >
            {!category && <option value="">Kategorie wählen…</option>}
            {categories.map((c) => <option key={c} value={c}>{c}</option>)}
            <option value="__new__">+ Neue Kategorie…</option>
          </select>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <FieldLabel>Typ</FieldLabel>
          <select value={matchType} onChange={(e) => setMatchType(e.target.value)} className={inputCls}>
            {Object.entries(MATCH_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
        </div>
        <div>
          <FieldLabel>Feld</FieldLabel>
          <select value={matchField} onChange={(e) => setMatchField(e.target.value)} className={inputCls}>
            {Object.entries(MATCH_FIELD_LABELS).map(([k, label]) => (
              <option key={k} value={k}>{label}{k === 'counterparty_iban' || k === 'creditor_id' ? ' (exakt)' : ''}</option>
            ))}
          </select>
        </div>
        <div>
          <FieldLabel>Gilt für</FieldLabel>
          <select value={direction} onChange={(e) => setDirection(e.target.value)} className={inputCls}>
            {Object.entries(RULE_DIRECTION_LABELS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
        </div>
        <div>
          <FieldLabel>Priorität</FieldLabel>
          <input
            type="number"
            value={priority}
            min={0}
            onChange={(e) => { const n = parseInt(e.target.value); setPriority(Number.isNaN(n) ? 100 : Math.max(0, n)); }}
            className={inputCls}
          />
        </div>
      </div>

      <div>
        <FieldLabel>Muster</FieldLabel>
        <input
          value={pattern}
          onChange={(e) => setPattern(e.target.value)}
          className={inputCls}
          placeholder={matchField === 'counterparty_iban' ? 'DE12 3456 …' : matchField === 'creditor_id' ? 'DE98ZZZ09999999999' : matchType === 'regex' ? 'z. B. REWE|LIDL|ALDI' : 'z. B. REWE'}
        />
        <p className="text-[11px] text-text-3 mt-1">
          {matchField === 'counterparty_iban' || matchField === 'creditor_id'
            ? 'Trifft genau diesen Empfänger, egal wie der Text lautet'
            : matchType === 'regex'
              ? 'Mehrere Begriffe mit | trennen'
              : matchType === 'exact'
              ? 'Ganzer Text muss passen, Groß- und Kleinschreibung egal'
              : 'Stichwort, Groß- und Kleinschreibung egal. Bis 4 Zeichen nur als ganzes Wort.'}
        </p>
        <RulePreviewHint pattern={pattern} matchField={matchField} matchType={matchType} direction={direction} category={effectiveCategory} />
      </div>

      {error && <div className="text-[12px] text-exp-red">{error}</div>}
      <div className="flex gap-2 justify-end">
        <Button variant="ghost" onClick={onCancel}>Abbrechen</Button>
        <Button type="submit">Speichern</Button>
      </div>
    </form>
  );
}
