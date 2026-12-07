import { FieldInput, FieldLabel } from '../../ui/Field';
import type { DraftColumns } from './ColumnMappingStep';

const VARIABLE_TOKENS = [
  '{type}', '{purpose}', '{counterparty}', '{amount}', '{bu_date}',
  '{value_date}', '{currency}', '{original_category}',
];

const HASH_OPTIONS = [
  'bu_date', 'amount', 'direction', 'counterparty', 'description',
  'type', 'purpose', 'value_date', 'counterparty_iban',
];

/** Setzt Beispielwerte aus den zugeordneten Spalten in die Vorlage ein, auch `{_col:Name}`. */
function resolvePreview(template: string, headers: string[], row: string[], columns: DraftColumns): string {
  const cell = (col: string) => { const idx = headers.indexOf(col); return idx >= 0 ? row[idx] || '' : ''; };
  let result = template;
  for (const [field, mapping] of Object.entries(columns)) {
    if (!mapping) continue;
    const value = mapping.column ? cell(mapping.column)
      : mapping.joinColumns ? mapping.joinColumns.map(cell).filter(Boolean).join(mapping.joinSeparator || ' ')
      : mapping.defaultValue ?? '';
    result = result.replace(new RegExp(`\\{${field}\\}`, 'g'), value);
  }
  return result.replace(/\{_col:([^}]+)\}/g, (_, colName: string) => cell(colName));
}

export default function DescriptionHashStep({ descriptionTemplate, hashFields, headers, sampleRows, columns, onUpdate }: {
  descriptionTemplate: string;
  hashFields: string[];
  headers: string[];
  sampleRows: string[][];
  columns: DraftColumns;
  onUpdate: (patch: { descriptionTemplate?: string; hashFields?: string[] }) => void;
}) {
  const append = (token: string) => onUpdate({ descriptionTemplate: descriptionTemplate ? `${descriptionTemplate} ${token}` : token });

  return (
    <div className="space-y-5">
      <div>
        <FieldLabel>Beschreibung</FieldLabel>
        <p className="text-[12px] text-text-3 mb-2">Daraus setzt sich die Beschreibung jeder Buchung zusammen.</p>
        <FieldInput
          value={descriptionTemplate}
          onChange={(v) => onUpdate({ descriptionTemplate: v })}
          placeholder="z. B. {type} {purpose}"
          className="font-mono"
        />

        <div className="flex flex-wrap gap-1.5 mt-2">
          {VARIABLE_TOKENS.map((token) => (
            <button
              key={token}
              onClick={() => append(token)}
              className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-accent/8 text-accent hover:bg-accent/15 transition-colors"
            >
              {token}
            </button>
          ))}
          {headers.slice(0, 8).map((h) => (
            <button
              key={`col-${h}`}
              onClick={() => append(`{_col:${h}}`)}
              className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-surface-2 text-text-3 hover:text-text transition-colors"
            >
              {`{_col:${h}}`}
            </button>
          ))}
        </div>

        {sampleRows.length > 0 && descriptionTemplate && (
          <div className="mt-3">
            <div className="text-[11px] font-medium text-text-3 mb-1">Vorschau</div>
            <div className="space-y-0.5">
              {sampleRows.slice(0, 3).map((row, i) => (
                <div key={i} className="text-[11px] font-mono text-text-2 bg-surface-2 rounded-sm px-2 py-1 truncate">
                  {resolvePreview(descriptionTemplate, headers, row, columns)}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <div>
        <FieldLabel>Doppelte Buchungen erkennen an</FieldLabel>
        <p className="text-[12px] text-text-3 mb-2">Stimmen diese Felder überein, gilt eine Buchung als schon vorhanden.</p>
        <div className="flex flex-wrap gap-2">
          {HASH_OPTIONS.map((field) => {
            const selected = hashFields.includes(field);
            return (
              <button
                key={field}
                aria-pressed={selected}
                onClick={() => onUpdate({ hashFields: selected ? hashFields.filter((f) => f !== field) : [...hashFields, field] })}
                className={`text-[11px] font-mono px-3 py-1.5 rounded-lg transition-colors ${selected ? 'bg-accent text-on-accent' : 'bg-surface-2 text-text-3 hover:text-text'}`}
              >
                {field}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
