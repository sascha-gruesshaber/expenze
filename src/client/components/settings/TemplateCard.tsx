import { useState, type ReactNode } from 'react';
import { Check, ChevronDown, ChevronUp, FileCode2, FlaskConical, Pencil, X } from 'lucide-react';
import { useDeleteBankTemplate, useTestBankTemplate, useUpdateBankTemplate } from '../../api/hooks';
import type { BankTemplate, ColumnMapping, TemplateTestRow } from '../../api/hooks';
import { fmtDate } from '../../lib/format';
import { useToast } from '../layout/Toast';
import { Button, IconButton } from '../ui/Button';
import { ConfirmDeleteButton } from '../ui/Confirm';
import { FieldTextarea, inputCls } from '../ui/Field';
import { Notice } from '../ui/Notice';
import { TxPreviewTable } from '../ui/TxPreviewTable';

const FORMATS: Record<string, { label: string; files: string; detection: string }> = {
  mt940: { label: 'MT940 / SWIFT', files: '.mta, .sta', detection: 'Automatisch (Feld :20:)' },
  camt052: { label: 'CAMT.052 / ISO 20022', files: '.xml', detection: 'Automatisch (CAMT.052)' },
  pdf: { label: 'PDF (liest die KI)', files: '.pdf', detection: 'Automatisch' },
};

function columnSummary(columns: Record<string, ColumnMapping | undefined>): string[] {
  return Object.entries(columns).flatMap(([key, m]) => {
    if (!m) return [];
    const col = m.column || m.joinColumns?.join(' + ') || `Spalte ${(m.fallbackIndex ?? 0) + 1}`;
    return [`${key} → ${col}`];
  });
}

function Badge({ className, children }: { className: string; children: ReactNode }) {
  return <span className={`text-[10px] px-1.5 py-0.5 rounded-sm font-semibold ${className}`}>{children}</span>;
}

function Row({ label, value, title }: { label: string; value: ReactNode; title?: string }) {
  return (
    <div className="flex justify-between gap-2">
      <span className="text-text-3 shrink-0">{label}</span>
      <span className="text-text font-mono truncate" title={title}>{value}</span>
    </div>
  );
}

function Detail({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <div>
      <div className="text-[12px] font-semibold text-text-2 mb-2 flex items-center gap-1.5">{title}</div>
      {children}
    </div>
  );
}

const codeLine = 'text-[12px] font-mono text-text-2 bg-surface-2 rounded-sm px-2 py-1';

export function TemplateCard({ template, readOnly }: { template: BankTemplate; readOnly?: boolean }) {
  const { toast, toastError } = useToast();
  const updateTemplate = useUpdateBankTemplate();
  const deleteTemplate = useDeleteBankTemplate();
  const testTemplate = useTestBankTemplate();
  const [expanded, setExpanded] = useState(false);
  const [testCsv, setTestCsv] = useState('');
  const [testResult, setTestResult] = useState<{ transactions: TemplateTestRow[]; total: number } | null>(null);
  const [testError, setTestError] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState(template.name);

  const config = template.config;
  const format = config._format && config._format !== 'csv' ? FORMATS[config._format] ?? { label: config._format, files: '–', detection: 'Automatisch' } : null;
  const header = config.detection?.headerStartsWith;

  function rename() {
    const trimmed = renameValue.trim();
    if (!trimmed || trimmed === template.name) { setRenaming(false); return; }
    updateTemplate.mutate({ id: template.id, name: trimmed }, { onSuccess: () => setRenaming(false), onError: (err) => toastError(err) });
  }

  function runTest() {
    if (!testCsv.trim()) return;
    setTestError(''); setTestResult(null);
    testTemplate.mutate(
      { config: template.config, csvText: testCsv, bankName: template.name },
      { onSuccess: setTestResult, onError: (err) => setTestError(err.message || 'Test fehlgeschlagen') },
    );
  }

  return (
    <div className="bg-surface rounded-2xl shadow-card border border-border hover:shadow-card-hover transition-shadow">
      <div className="p-5 pb-3">
        <div className="flex items-start justify-between mb-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl flex items-center justify-center bg-accent/8 shrink-0">
              <FileCode2 size={18} className="text-accent" />
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-text-3 flex items-center gap-2">
                {template.is_builtin && <Badge className="bg-accent/10 text-accent">Eingebaut</Badge>}
                {template.is_ai_generated && <Badge className="bg-exp-purple/10 text-exp-purple">Von der KI</Badge>}
                {!template.is_builtin && !template.is_ai_generated && <Badge className="bg-surface-2 text-text-3">Eigene</Badge>}
                {template.created_at && <span className="text-[10px] text-text-3">{fmtDate(template.created_at)}</span>}
              </div>
              {renaming ? (
                <div className="flex items-center gap-1.5 mt-0.5">
                  <input
                    type="text" value={renameValue} onChange={(e) => setRenameValue(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') rename(); if (e.key === 'Escape') setRenaming(false); }}
                    className={`${inputCls} py-0.5 px-2 text-[14px] font-heading font-semibold`}
                    autoFocus
                  />
                  <IconButton tone="accent" title="Speichern" onClick={rename}><Check size={14} /></IconButton>
                  <IconButton title="Abbrechen" onClick={() => setRenaming(false)}><X size={14} /></IconButton>
                </div>
              ) : (
                <div className="font-heading font-semibold text-[14px] text-text truncate">{template.name}</div>
              )}
            </div>
          </div>
          {!readOnly && (
            <div className="flex items-center gap-1 shrink-0">
              <IconButton tone="accent" title="Umbenennen" onClick={() => { setRenaming(true); setRenameValue(template.name); }}>
                <Pencil size={14} />
              </IconButton>
              <ConfirmDeleteButton
                title="Vorlage löschen"
                message={`Vorlage „${template.name}“ löschen? Dateien in diesem Format liest danach wieder die KI.`}
                onConfirm={() => deleteTemplate.mutateAsync(template.id).then(() => toast('Vorlage gelöscht'), (err) => { toastError(err); throw err; })}
              />
            </div>
          )}
        </div>

        <div className="space-y-1.5 text-[12px]">
          {format ? (
            <>
              <Row label="Format" value={format.label} />
              <Row label="Dateitypen" value={format.files} />
              <Row label="Erkennung" value={format.detection} />
            </>
          ) : (
            <>
              <Row label="Erkennung" title={header} value={header ? `„${header.length > 50 ? `${header.slice(0, 50)}…` : header}“` : '–'} />
              <Row label="Trennzeichen" value={config.csv?.delimiter === 'auto' ? 'automatisch' : `„${config.csv?.delimiter ?? ''}“`} />
              <Row label="Beschreibung" title={config.descriptionTemplate} value={config.descriptionTemplate || '–'} />
            </>
          )}
        </div>

        {template.matchedAccounts && template.matchedAccounts.length > 0 && (
          <div className="mt-3 pt-3 border-t border-border/50 flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-text-3">Konten:</span>
            {template.matchedAccounts.map((a, i) => (
              <span key={i} className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm bg-surface-2 text-text-2 font-medium">
                {a.name}
                <span className="text-text-3 font-normal">({a.txCount})</span>
              </span>
            ))}
          </div>
        )}
        {template.txCount === 0 && !template.is_builtin && (
          <div className="mt-3 pt-3 border-t border-border/50 text-[11px] text-text-3">Noch nichts importiert</div>
        )}
      </div>

      {!readOnly && (
        <div className="border-t border-border">
          <button
            onClick={() => setExpanded(!expanded)}
            className="w-full flex items-center justify-between px-5 py-2.5 text-[12px] font-medium text-text-3 hover:text-text-2 transition-colors"
          >
            <span>{expanded ? 'Details ausblenden' : 'Details anzeigen'}</span>
            {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>

          {expanded && (
            <div className="px-5 pb-5 space-y-4">
              <Detail title="Spaltenzuordnung">
                <div className="space-y-1">
                  {columnSummary(config.columns ?? {}).map(c => <div key={c} className={codeLine}>{c}</div>)}
                </div>
              </Detail>
              <Detail title="Erkennung doppelter Buchungen">
                <div className="flex flex-wrap gap-1.5">
                  {(config.hashFields ?? []).map(f => <span key={f} className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-accent/8 text-accent">{f}</span>)}
                </div>
              </Detail>
              {config.typeMap && Object.keys(config.typeMap).length > 0 && (
                <Detail title="Typ-Zuordnung">
                  <div className="space-y-1">
                    {Object.entries(config.typeMap).map(([k, v]) => <div key={k} className={codeLine}>{k} → {v}</div>)}
                  </div>
                </Detail>
              )}
              {config.fallbacks && config.fallbacks.length > 0 && (
                <Detail title="Ersatzwerte">
                  <div className="space-y-1">
                    {config.fallbacks.map((fb, i) => <div key={i} className={codeLine}>{fb.field} leer → {fb.copyFrom}</div>)}
                  </div>
                </Detail>
              )}
              <Detail title={<><FlaskConical size={13} /> Vorlage testen</>}>
                <FieldTextarea
                  value={testCsv}
                  onChange={setTestCsv}
                  placeholder="Kopfzeile und ein paar Zeilen einfügen…"
                  className="h-24 text-[12px] font-mono"
                />
                <Button size="sm" className="mt-2" onClick={runTest} disabled={!testCsv.trim()} busy={testTemplate.isPending}>Testen</Button>
                {testError && <Notice tone="error" className="mt-2">{testError}</Notice>}
                {testResult && (
                  <div className="mt-2">
                    <div className="text-[12px] text-text-2 mb-1">
                      {testResult.total > testResult.transactions.length ? `${testResult.total} Buchungen erkannt, die ersten ${testResult.transactions.length}:` : `${testResult.total} Buchungen erkannt:`}
                    </div>
                    <TxPreviewTable rows={testResult.transactions} className="max-h-48 rounded-lg border border-border" />
                  </div>
                )}
              </Detail>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
