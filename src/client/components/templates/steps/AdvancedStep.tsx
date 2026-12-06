import type { ReactNode } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { FallbackRule } from '../../../api/hooks';
import { FieldInput, FieldSelect } from '../../ui/Field';
import { IconButton } from '../../ui/Button';

const FIELD_OPTIONS = [
  'counterparty', 'type', 'purpose', 'description',
  'counterparty_iban', 'counterparty_bic', 'value_date',
].map(f => ({ value: f, label: f }));

function Block({ title, hint, onAdd, empty, children }: { title: string; hint: string; onAdd: () => void; empty: string | false; children: ReactNode }) {
  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <div>
          <div className="text-[12px] font-semibold text-text-2">{title}</div>
          <div className="text-[11px] text-text-3">{hint}</div>
        </div>
        <button onClick={onAdd} className="flex items-center gap-1 text-[11px] font-medium text-accent hover:text-accent-2 transition-colors">
          <Plus size={12} /> Hinzufügen
        </button>
      </div>
      {empty ? <div className="text-[12px] text-text-3 bg-surface-2 rounded-lg px-3 py-2">{empty}</div> : <div className="space-y-2">{children}</div>}
    </div>
  );
}

export default function AdvancedStep({ typeMap, fallbacks, onUpdate }: {
  typeMap: Record<string, string>;
  fallbacks: FallbackRule[];
  onUpdate: (patch: { typeMap?: Record<string, string>; fallbacks?: FallbackRule[] }) => void;
}) {
  const typeEntries = Object.entries(typeMap);

  const updateTypeEntry = (oldKey: string, newKey: string, value: string) => {
    const next = { ...typeMap };
    if (oldKey !== newKey) delete next[oldKey];
    next[newKey] = value;
    onUpdate({ typeMap: next });
  };

  const removeTypeEntry = (key: string) => {
    const next = { ...typeMap };
    delete next[key];
    onUpdate({ typeMap: next });
  };

  const updateFallback = (index: number, patch: Partial<FallbackRule>) =>
    onUpdate({ fallbacks: fallbacks.map((fb, i) => (i === index ? { ...fb, ...patch } : fb)) });

  return (
    <div className="space-y-6">
      <p className="text-[13px] text-text-2">Optional.</p>

      <Block
        title="Typ-Zuordnung"
        hint="Buchungstext der CSV einem Typ zuordnen"
        onAdd={() => onUpdate({ typeMap: { ...typeMap, '': '' } })}
        empty={typeEntries.length === 0 && 'Keine Typ-Zuordnungen.'}
      >
        {typeEntries.map(([key, value], i) => (
          <div key={i} className="flex items-center gap-2">
            <FieldInput value={key} onChange={(v) => updateTypeEntry(key, v, value)} placeholder="Wert in der CSV" className="flex-1 py-1.5 text-[12px] font-mono" />
            <span className="text-[12px] text-text-3">→</span>
            <FieldInput value={value} onChange={(v) => updateTypeEntry(key, key, v)} placeholder="Typ" className="flex-1 py-1.5 text-[12px] font-mono" />
            <IconButton tone="danger" title="Zuordnung entfernen" onClick={() => removeTypeEntry(key)}><Trash2 size={13} /></IconButton>
          </div>
        ))}
      </Block>

      <Block
        title="Ersatzwerte"
        hint="Ist ein Feld leer, nimm den Wert aus einem anderen."
        onAdd={() => onUpdate({ fallbacks: [...fallbacks, { field: 'counterparty', when: 'empty', copyFrom: 'type' }] })}
        empty={fallbacks.length === 0 && 'Keine Ersatzwerte.'}
      >
        {fallbacks.map((fb, i) => (
          <div key={i} className="flex items-center gap-2">
            <span className="text-[12px] text-text-3 shrink-0">Ist</span>
            <FieldSelect value={fb.field} onChange={(v) => updateFallback(i, { field: v })} options={FIELD_OPTIONS} className="py-1.5 text-[12px] w-auto" />
            <span className="text-[12px] text-text-3 shrink-0">leer, nimm</span>
            <FieldSelect value={fb.copyFrom} onChange={(v) => updateFallback(i, { copyFrom: v })} options={FIELD_OPTIONS} className="py-1.5 text-[12px] w-auto" />
            <IconButton tone="danger" title="Ersatzwert entfernen" onClick={() => onUpdate({ fallbacks: fallbacks.filter((_, j) => j !== i) })}><Trash2 size={13} /></IconButton>
          </div>
        ))}
      </Block>
    </div>
  );
}
