import { useState } from 'react';
import { ChevronDown, ChevronUp, Check } from 'lucide-react';
import type { ColumnMapping } from '../../../api/hooks';
import { FieldInput, FieldLabel, FieldSelect, inputCls } from '../../ui/Field';
import { Notice } from '../../ui/Notice';

/** Zuordnung im Entstehen: Die Spalte fehlt, solange noch nichts gewählt ist oder Spalten verbunden werden. */
export type DraftMapping = Partial<ColumnMapping>;
export type DraftColumns = Record<string, DraftMapping | undefined>;

interface Props {
  headers: string[];
  sampleRows: string[][];
  columns: DraftColumns;
  onUpdate: (columns: DraftColumns) => void;
}

const FIELD_LABELS: Record<string, string> = {
  bu_date: 'Buchungsdatum',
  counterparty: 'Empfänger',
  amount: 'Betrag',
  account_number: 'Kontonummer',
  iban: 'IBAN',
  bank_name: 'Bankname',
  value_date: 'Valutadatum',
  type: 'Buchungstext',
  counterparty_iban: 'IBAN des Empfängers',
  counterparty_bic: 'BIC des Empfängers',
  purpose: 'Verwendungszweck',
  currency: 'Währung',
  balance_after: 'Saldo',
  creditor_id: 'Gläubiger-ID',
  mandate_reference: 'Mandatsreferenz',
  original_category: 'Originalkategorie',
};

export const REQUIRED_FIELDS = ['bu_date', 'counterparty', 'amount'];
const OPTIONAL_FIELDS = [
  'account_number', 'iban', 'bank_name', 'value_date', 'type',
  'counterparty_iban', 'counterparty_bic', 'purpose', 'currency',
  'balance_after', 'creditor_id', 'mandate_reference', 'original_category',
];

type MappingMode = 'single' | 'join' | 'default';

function getPreviewValue(mapping: DraftMapping | undefined, headers: string[], row: string[]): string {
  if (!mapping) return '–';
  if (mapping.defaultValue) return mapping.defaultValue;
  if (mapping.joinColumns && mapping.joinColumns.length > 0) {
    const sep = mapping.joinSeparator || ' ';
    return mapping.joinColumns
      .map((col) => {
        const idx = headers.indexOf(col);
        return idx >= 0 ? row[idx] || '' : '';
      })
      .filter(Boolean)
      .join(sep) || '–';
  }
  if (mapping.column) {
    const idx = headers.indexOf(mapping.column);
    if (idx >= 0) return row[idx] || '–';
    return '–';
  }
  if (mapping.fallbackIndex !== undefined) {
    return row[mapping.fallbackIndex] || '–';
  }
  return '–';
}

function getMappingMode(mapping: DraftMapping | undefined): MappingMode {
  if (!mapping) return 'single';
  if (mapping.defaultValue) return 'default';
  if (mapping.joinColumns && mapping.joinColumns.length > 0) return 'join';
  return 'single';
}

/** Feld hat eine Spalte, verbundene Spalten, eine Ersatzspalte oder einen Standardwert. */
export function isMapped(mapping: DraftMapping | undefined): boolean {
  if (!mapping) return false;
  if (mapping.defaultValue) return true;
  if (mapping.column) return true;
  if (mapping.joinColumns && mapping.joinColumns.length > 0) return true;
  if (mapping.fallbackIndex !== undefined) return true;
  return false;
}

function FieldRow({
  field, headers, sampleRows, mapping, onChange,
}: {
  field: string;
  headers: string[];
  sampleRows: string[][];
  mapping: DraftMapping | undefined;
  onChange: (mapping: DraftMapping | undefined) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const isRequired = REQUIRED_FIELDS.includes(field);
  const mapped = isMapped(mapping);
  const mode = getMappingMode(mapping);

  const setMode = (newMode: MappingMode) => {
    if (newMode === 'single') onChange({ column: '' });
    else if (newMode === 'join') onChange({ joinColumns: [], joinSeparator: ' ' });
    else onChange({ defaultValue: '' });
  };

  return (
    <div className={`rounded-xl border transition-colors ${expanded ? 'border-accent/30 bg-accent/3' : 'border-border bg-surface'}`}>
      <button
        onClick={() => setExpanded(!expanded)}
        aria-expanded={expanded}
        className="w-full flex items-center justify-between px-4 py-3 text-left"
      >
        <div className="flex items-center gap-2.5">
          {isRequired && (
            <div className={`w-1.5 h-1.5 rounded-full ${mapped ? 'bg-good' : 'bg-exp-red'}`} />
          )}
          <span className="text-[13px] font-medium text-text">{FIELD_LABELS[field] || field}</span>
          <span className="text-[11px] font-mono text-text-3">{field}</span>
        </div>
        <div className="flex items-center gap-2">
          {mapped ? (
            <span className="flex items-center gap-1 text-[11px] font-mono text-accent">
              <Check size={12} />
              {mapping?.column || mapping?.joinColumns?.join(' + ') || mapping?.defaultValue || `Spalte ${(mapping?.fallbackIndex ?? 0) + 1}`}
            </span>
          ) : (
            <span className="text-[11px] text-text-3">nicht zugeordnet</span>
          )}
          {expanded ? <ChevronUp size={14} className="text-text-3" /> : <ChevronDown size={14} className="text-text-3" />}
        </div>
      </button>

      {expanded && (
        <div className="px-4 pb-4 space-y-3 border-t border-border/50 pt-3">
          <div className="flex gap-1">
            {(['single', 'join', 'default'] as MappingMode[]).map((m) => (
              <button
                key={m}
                onClick={() => setMode(m)}
                className={`px-3 py-1.5 text-[11px] font-medium rounded-lg transition-colors ${
                  mode === m ? 'bg-accent text-on-accent' : 'bg-surface-2 text-text-3 hover:text-text'
                }`}
              >
                {m === 'single' ? 'Einzelne Spalte' : m === 'join' ? 'Spalten verbinden' : 'Standardwert'}
              </button>
            ))}
          </div>

          {mode === 'single' && (
            <div className="space-y-2">
              <FieldSelect
                value={mapping?.column || ''}
                onChange={(v) => onChange({ ...mapping, column: v, joinColumns: undefined, defaultValue: undefined })}
                options={[{ value: '', label: 'Spalte wählen…' }, ...headers.map(h => ({ value: h, label: h }))]}
                className="text-[12px]"
              />
              <div>
                <FieldLabel>Ersatzspalte (optional)</FieldLabel>
                <input
                  type="number"
                  value={mapping?.fallbackIndex ?? ''}
                  onChange={(e) => onChange({ ...mapping, fallbackIndex: e.target.value ? parseInt(e.target.value) : undefined })}
                  placeholder="z. B. 3"
                  min={0}
                  className={`${inputCls} py-1.5 text-[12px]`}
                />
              </div>
            </div>
          )}

          {mode === 'join' && (
            <div className="space-y-2">
              <div className="text-[11px] text-text-3 mb-1">Spalten anklicken zum Hinzufügen oder Entfernen</div>
              <div className="flex flex-wrap gap-1.5">
                {headers.map((h) => {
                  const selected = mapping?.joinColumns?.includes(h) ?? false;
                  return (
                    <button
                      key={h}
                      onClick={() => {
                        const current = mapping?.joinColumns || [];
                        const next = selected ? current.filter((c) => c !== h) : [...current, h];
                        onChange({ ...mapping, joinColumns: next, column: undefined, defaultValue: undefined });
                      }}
                      className={`text-[11px] font-mono px-2.5 py-1 rounded-full transition-colors ${
                        selected ? 'bg-accent text-on-accent' : 'bg-surface-2 text-text-3 hover:text-text hover:bg-surface-2/80'
                      }`}
                    >
                      {h}
                    </button>
                  );
                })}
              </div>
              <div>
                <FieldLabel>Trennzeichen</FieldLabel>
                <FieldInput
                  value={mapping?.joinSeparator ?? ' '}
                  onChange={(v) => onChange({ ...mapping, joinSeparator: v })}
                  className="py-1.5 text-[12px] font-mono"
                />
              </div>
            </div>
          )}

          {mode === 'default' && (
            <FieldInput
              value={mapping?.defaultValue ?? ''}
              onChange={(v) => onChange({ defaultValue: v, column: undefined, joinColumns: undefined })}
              placeholder="z. B. EUR"
              className="text-[12px]"
            />
          )}

          {sampleRows.length > 0 && (
            <div>
              <div className="text-[11px] font-medium text-text-3 mb-1">Vorschau</div>
              <div className="space-y-0.5">
                {sampleRows.slice(0, 3).map((row, i) => (
                  <div key={i} className="text-[11px] font-mono text-text-2 bg-surface-2 rounded-sm px-2 py-1 truncate">
                    {getPreviewValue(mapping, headers, row)}
                  </div>
                ))}
              </div>
            </div>
          )}

          {mapped && !isRequired && (
            <button
              onClick={() => onChange(undefined)}
              className="text-[11px] text-text-3 hover:text-exp-red transition-colors"
            >
              Zuordnung entfernen
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export default function ColumnMappingStep({ headers, sampleRows, columns, onUpdate }: Props) {
  const requiredMapped = REQUIRED_FIELDS.every((f) => isMapped(columns[f]));

  const updateField = (field: string, mapping: DraftMapping | undefined) => {
    const next = { ...columns };
    if (mapping) next[field] = mapping;
    else delete next[field];
    onUpdate(next);
  };

  return (
    <div className="space-y-4">
      {!requiredMapped && <Notice tone="warn">Buchungsdatum, Empfänger und Betrag brauchen eine Spalte.</Notice>}

      <div>
        <div className="text-[12px] font-semibold text-text-2 mb-2">Pflichtfelder</div>
        <div className="space-y-2">
          {REQUIRED_FIELDS.map((f) => (
            <FieldRow
              key={f}
              field={f}
              headers={headers}
              sampleRows={sampleRows}
              mapping={columns[f]}
              onChange={(m) => updateField(f, m)}
            />
          ))}
        </div>
      </div>

      <div>
        <div className="text-[12px] font-semibold text-text-2 mb-2">Optionale Felder</div>
        <div className="space-y-2">
          {OPTIONAL_FIELDS.map((f) => (
            <FieldRow
              key={f}
              field={f}
              headers={headers}
              sampleRows={sampleRows}
              mapping={columns[f]}
              onChange={(m) => updateField(f, m)}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
