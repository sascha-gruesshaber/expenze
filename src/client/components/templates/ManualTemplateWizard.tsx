import { useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { ColumnMapping, CsvTemplateConfig, FallbackRule } from '../../api/hooks';
import CsvUploadStep from './steps/CsvUploadStep';
import BasicSettingsStep, { type BasicSettings } from './steps/BasicSettingsStep';
import ColumnMappingStep, { REQUIRED_FIELDS, isMapped, type DraftColumns } from './steps/ColumnMappingStep';
import DescriptionHashStep from './steps/DescriptionHashStep';
import AdvancedStep from './steps/AdvancedStep';
import TestSaveStep from './steps/TestSaveStep';
import { Button } from '../ui/Button';
import { Modal, ModalFooter } from '../ui/Modal';
import { Notice } from '../ui/Notice';

const STEPS = ['CSV', 'Grundlagen', 'Spalten', 'Beschreibung', 'Erweitert', 'Speichern'];

/** Trennzeichen raten wie csvUtils.ts auf dem Server */
function detectDelimiter(line: string): ';' | ',' {
  let semi = 0, comma = 0;
  for (const ch of line) {
    if (ch === ';') semi++;
    else if (ch === ',') comma++;
  }
  return semi >= comma ? ';' : ',';
}

/** Liest die ersten zehn CSV-Zeilen für die Vorschau, mit Anführungszeichen */
function parsePreviewRows(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  const len = text.length;
  let i = 0;
  while (i < len && rows.length < 10) {
    const row: string[] = [];
    while (i < len) {
      if (text[i] === '"') {
        i++;
        let field = '';
        while (i < len) {
          if (text[i] === '"') {
            if (i + 1 < len && text[i + 1] === '"') { field += '"'; i += 2; }
            else { i++; break; }
          } else { field += text[i]; i++; }
        }
        row.push(field);
        if (i < len && text[i] === delimiter) i++;
        else { if (i < len && text[i] === '\r') i++; if (i < len && text[i] === '\n') i++; break; }
      } else {
        let field = '';
        while (i < len && text[i] !== delimiter && text[i] !== '\r' && text[i] !== '\n') { field += text[i]; i++; }
        row.push(field);
        if (i < len && text[i] === delimiter) i++;
        else { if (i < len && text[i] === '\r') i++; if (i < len && text[i] === '\n') i++; break; }
      }
    }
    if (row.length > 0 && !(row.length === 1 && row[0] === '')) rows.push(row);
  }
  return rows;
}

/** Nur Felder mit Inhalt; `column` fehlt bei verbundenen Spalten oder Standardwert, damit kommt der Parser zurecht. */
function cleanColumns(columns: DraftColumns): Record<string, ColumnMapping> {
  const out: Record<string, ColumnMapping> = {};
  for (const [key, m] of Object.entries(columns)) {
    if (!m || !isMapped(m)) continue;
    const clean: Partial<ColumnMapping> = {};
    if (m.column) clean.column = m.column;
    if (m.fallbackIndex !== undefined) clean.fallbackIndex = m.fallbackIndex;
    if (m.defaultValue) clean.defaultValue = m.defaultValue;
    if (m.joinColumns?.length) {
      clean.joinColumns = m.joinColumns;
      if (m.joinSeparator && m.joinSeparator !== ' ') clean.joinSeparator = m.joinSeparator;
    }
    out[key] = clean as ColumnMapping;
  }
  return out;
}

export default function ManualTemplateWizard({ onClose }: { onClose: () => void }) {
  const [step, setStep] = useState(0);
  const [csvText, setCsvText] = useState('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [sampleRows, setSampleRows] = useState<string[][]>([]);
  const [basics, setBasics] = useState<BasicSettings>({ templateName: '', templateId: '', delimiter: 'auto', headerStartsWith: '', minColumnsPerRow: 5 });
  const [columns, setColumns] = useState<DraftColumns>({ bu_date: { column: '' }, counterparty: { column: '' }, amount: { column: '' } });
  const [descriptionTemplate, setDescriptionTemplate] = useState('{type} {purpose}');
  const [hashFields, setHashFields] = useState<string[]>(['bu_date', 'amount', 'direction', 'counterparty']);
  const [typeMap, setTypeMap] = useState<Record<string, string>>({});
  const [fallbacks, setFallbacks] = useState<FallbackRule[]>([]);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  // Mit Eingaben fragt Schließen (Esc, daneben klicken, X) erst nach
  const isDirty = step > 0 || csvText.trim() !== '';
  const requestClose = () => (isDirty ? setConfirmDiscard(true) : onClose());

  function processCsv(text: string) {
    setCsvText(text);
    const rawHeader = text.split('\n').find(l => l.trim());
    if (!rawHeader) return;
    const delim = basics.delimiter === 'auto' ? detectDelimiter(rawHeader) : basics.delimiter;
    const rows = parsePreviewRows(text, delim);
    if (rows.length === 0) return;
    const hdrs = rows[0].map(h => h.trim());
    setHeaders(hdrs);
    setSampleRows(rows.slice(1, 6));
    setBasics(b => ({ ...b, headerStartsWith: rawHeader.substring(0, 30), minColumnsPerRow: hdrs.length }));
    setStep(1);
  }

  const config: CsvTemplateConfig = {
    detection: { headerStartsWith: basics.headerStartsWith.trim() },
    csv: { delimiter: basics.delimiter, minColumnsPerRow: basics.minColumnsPerRow },
    columns: cleanColumns(columns),
    descriptionTemplate,
    hashFields,
    ...(Object.keys(typeMap).length > 0 ? { typeMap } : {}),
    ...(fallbacks.length > 0 ? { fallbacks } : {}),
  };

  const canAdvance = (s: number): boolean => {
    switch (s) {
      case 0: return csvText.trim().length > 0 && headers.length > 0;
      case 1: return !!basics.templateName.trim() && !!basics.templateId.trim() && !!basics.headerStartsWith.trim();
      case 2: return REQUIRED_FIELDS.every(f => isMapped(columns[f]));
      case 3: return descriptionTemplate.trim().length > 0 && hashFields.length > 0;
      default: return true;
    }
  };

  return (
    <Modal onClose={requestClose} size="xl" label="CSV-Vorlage anlegen">
      {confirmDiscard && (
        <Notice
          tone="warn"
          className="mx-4 mt-4 animate-confirm-slide-in"
          action={
            <span className="flex gap-2">
              <Button size="sm" variant="ghost" onClick={() => setConfirmDiscard(false)}>Weiter bearbeiten</Button>
              <Button size="sm" variant="danger" onClick={onClose}>Verwerfen</Button>
            </span>
          }
        >
          <span className="font-medium text-text">Eingaben verwerfen?</span>
        </Notice>
      )}

      <div className="flex items-start justify-between gap-3 px-6 pt-5 pb-4 border-b border-border shrink-0">
        <div className="min-w-0">
          <h2 className="font-heading font-semibold text-[16px] text-text">CSV-Vorlage anlegen</h2>
          <ol className="flex flex-wrap items-center gap-1.5 mt-2">
            {STEPS.map((label, i) => (
              <li key={label} className="flex items-center gap-1.5" aria-current={i === step ? 'step' : undefined}>
                <span className={`w-2 h-2 rounded-full transition-colors ${i === step ? 'bg-accent' : i < step ? 'bg-accent/40' : 'bg-border'}`} />
                <span className={`text-[10px] ${i === step ? 'text-text font-medium' : 'text-text-3'}`}>{label}</span>
                {i < STEPS.length - 1 && <span className="w-3 h-px bg-border" />}
              </li>
            ))}
          </ol>
        </div>
        <button onClick={requestClose} aria-label="Schließen" className="p-1.5 rounded-lg text-text-3 hover:text-text hover:bg-surface-2 transition-colors">
          <X size={18} />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto min-h-0 px-6 py-5">
        {step === 0 && <CsvUploadStep csvText={csvText} onCsvLoaded={processCsv} />}
        {step === 1 && <BasicSettingsStep values={basics} headers={headers} onUpdate={(patch) => setBasics(b => ({ ...b, ...patch }))} />}
        {step === 2 && <ColumnMappingStep headers={headers} sampleRows={sampleRows} columns={columns} onUpdate={setColumns} />}
        {step === 3 && (
          <DescriptionHashStep
            descriptionTemplate={descriptionTemplate}
            hashFields={hashFields}
            headers={headers}
            sampleRows={sampleRows}
            columns={columns}
            onUpdate={(patch) => {
              if (patch.descriptionTemplate !== undefined) setDescriptionTemplate(patch.descriptionTemplate);
              if (patch.hashFields !== undefined) setHashFields(patch.hashFields);
            }}
          />
        )}
        {step === 4 && (
          <AdvancedStep
            typeMap={typeMap}
            fallbacks={fallbacks}
            onUpdate={(patch) => {
              if (patch.typeMap !== undefined) setTypeMap(patch.typeMap);
              if (patch.fallbacks !== undefined) setFallbacks(patch.fallbacks);
            }}
          />
        )}
        {step === 5 && <TestSaveStep templateName={basics.templateName} templateId={basics.templateId} config={config} csvText={csvText} onClose={onClose} />}
      </div>

      <ModalFooter left={step > 0 && <Button variant="secondary" icon={<ChevronLeft size={15} />} onClick={() => setStep(step - 1)}>Zurück</Button>}>
        {step === 4 && <Button variant="ghost" onClick={() => setStep(5)}>Überspringen</Button>}
        {step < 5 && (
          <Button onClick={() => setStep(step + 1)} disabled={!canAdvance(step)}>
            Weiter <ChevronRight size={15} />
          </Button>
        )}
      </ModalFooter>
    </Modal>
  );
}
