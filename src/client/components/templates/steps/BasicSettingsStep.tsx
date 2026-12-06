import { Field, FieldInput, FieldSelect, inputCls } from '../../ui/Field';

export interface BasicSettings {
  templateName: string;
  templateId: string;
  delimiter: 'auto' | ';' | ',';
  headerStartsWith: string;
  minColumnsPerRow: number;
}

const DELIMITERS = [
  { value: 'auto', label: 'Automatisch' },
  { value: ';', label: 'Semikolon (;)' },
  { value: ',', label: 'Komma (,)' },
];

/** Kennung aus dem Namen: „Sparkasse München“ → „csv-sparkasse-m-nchen“. */
const autoId = (name: string) => 'csv-' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');

export default function BasicSettingsStep({ values, headers, onUpdate }: {
  values: BasicSettings;
  headers: string[];
  onUpdate: (patch: Partial<BasicSettings>) => void;
}) {
  const { templateName, templateId, delimiter, headerStartsWith, minColumnsPerRow } = values;

  return (
    <div className="space-y-4">
      <p className="text-[13px] text-text-2">Die meisten Werte sind schon erkannt.</p>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Field label="Name">
          <FieldInput
            value={templateName}
            onChange={(name) => {
              // Die Kennung folgt dem Namen, solange sie niemand von Hand geändert hat
              const followId = !templateId || templateId === autoId(templateName);
              onUpdate(followId ? { templateName: name, templateId: autoId(name) } : { templateName: name });
            }}
            placeholder="z. B. Sparkasse München"
          />
        </Field>
        <Field label="Kennung">
          <FieldInput value={templateId} onChange={(v) => onUpdate({ templateId: v })} placeholder="z. B. csv-sparkasse" className="font-mono" />
        </Field>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Field label="Trennzeichen">
          <FieldSelect value={delimiter} onChange={(v) => onUpdate({ delimiter: v as BasicSettings['delimiter'] })} options={DELIMITERS} />
        </Field>
        <Field label="Mindestens Spalten je Zeile">
          <input
            type="number"
            value={minColumnsPerRow}
            onChange={(e) => onUpdate({ minColumnsPerRow: parseInt(e.target.value) || 1 })}
            min={1}
            className={inputCls}
          />
        </Field>
      </div>

      <Field label="Erkennen an (Kopfzeile beginnt mit)">
        <FieldInput value={headerStartsWith} onChange={(v) => onUpdate({ headerStartsWith: v })} placeholder="Anfang der Kopfzeile" className="font-mono" />
      </Field>

      {headers.length > 0 && (
        <div>
          <div className="text-[12px] font-medium text-text-2 mb-2">Erkannte Spalten ({headers.length})</div>
          <div className="flex flex-wrap gap-1.5">
            {headers.map((h, i) => (
              <span key={`${h}-${i}`} className="text-[11px] font-mono px-2.5 py-1 rounded-full bg-accent/8 text-accent">{h}</span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
