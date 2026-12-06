import { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, Code2, Eye, Save } from 'lucide-react';
import { useCreateBankTemplate, useTestBankTemplate } from '../../../api/hooks';
import type { CsvTemplateConfig, TemplateTestRow } from '../../../api/hooks';
import { useToast } from '../../layout/Toast';
import { Button } from '../../ui/Button';
import { Notice } from '../../ui/Notice';
import { TxPreviewTable } from '../../ui/TxPreviewTable';

const errorText = (err: unknown) => (err as Error)?.message || 'unbekannter Fehler';

export default function TestSaveStep({ templateName, templateId, config, csvText, onClose }: {
  templateName: string;
  templateId: string;
  config: CsvTemplateConfig;
  csvText: string;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const testMutation = useTestBankTemplate();
  const createMutation = useCreateBankTemplate();
  const [testResult, setTestResult] = useState<{ transactions: TemplateTestRow[]; total: number } | null>(null);
  const [error, setError] = useState('');
  const [showJson, setShowJson] = useState(false);
  const complete = !!templateName.trim() && !!templateId.trim();

  function runTest() {
    setError('');
    setTestResult(null);
    testMutation.mutate(
      { config, csvText, bankName: templateName || 'Test' },
      { onSuccess: setTestResult, onError: (err) => setError(`Test fehlgeschlagen: ${errorText(err)}`) },
    );
  }

  // Beim Öffnen des Schritts einmal testen
  useEffect(() => { if (csvText.trim()) runTest(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function save() {
    if (!complete) { setError('Name und Kennung fehlen.'); return; }
    setError('');
    createMutation.mutate(
      { id: templateId.trim(), name: templateName.trim(), config },
      {
        onSuccess: () => { toast('Vorlage gespeichert'); onClose(); },
        onError: (err) => setError(`Speichern fehlgeschlagen: ${errorText(err)}`),
      },
    );
  }

  return (
    <div className="space-y-4">
      <p className="text-[13px] text-text-2">Prüf das Ergebnis und speichere die Vorlage.</p>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-[13px]">
        <div>
          <div className="text-[11px] font-semibold text-text-3 uppercase tracking-wide mb-1">Name</div>
          <div className="text-text font-medium truncate">{templateName || '–'}</div>
        </div>
        <div>
          <div className="text-[11px] font-semibold text-text-3 uppercase tracking-wide mb-1">Kennung</div>
          <div className="text-text font-mono truncate">{templateId || '–'}</div>
        </div>
      </div>

      <Button size="sm" variant="secondary" icon={<Eye size={14} />} onClick={runTest} disabled={!csvText.trim()} busy={testMutation.isPending}>
        Erneut testen
      </Button>

      {error && <Notice tone="error">{error}</Notice>}

      {testResult && (
        <div>
          <div className="text-[12px] text-text-2 mb-1">
            {testResult.total > testResult.transactions.length
              ? `${testResult.total} Buchungen erkannt, die ersten ${testResult.transactions.length}:`
              : `${testResult.total} Buchungen erkannt`}
          </div>
          <TxPreviewTable rows={testResult.transactions} className="max-h-48 rounded-lg border border-border" />
        </div>
      )}

      <div>
        <button
          onClick={() => setShowJson(!showJson)}
          aria-expanded={showJson}
          className="flex items-center gap-1.5 text-[12px] font-medium text-text-3 hover:text-text-2 transition-colors"
        >
          <Code2 size={14} />
          {showJson ? 'Konfiguration ausblenden' : 'Konfiguration anzeigen'}
          {showJson ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
        </button>
        {showJson && (
          <pre className="mt-2 text-[11px] font-mono bg-surface-2 border border-border rounded-lg p-3 overflow-auto max-h-48 text-text-2">
            {JSON.stringify(config, null, 2)}
          </pre>
        )}
      </div>

      <div className="border-t border-border pt-4">
        <Button icon={<Save size={15} />} onClick={save} disabled={!complete} busy={createMutation.isPending}>Vorlage speichern</Button>
      </div>
    </div>
  );
}
