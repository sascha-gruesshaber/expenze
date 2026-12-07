import { useState } from 'react';
import { Brain, Shield } from 'lucide-react';
import { useAiImportSetting, useAiModel, useAiSettings, useSaveAiImportSetting } from '../../api/hooks';
import { useToast } from '../layout/Toast';
import { ModelBrowserDialog } from '../layout/ModelBrowserDialog';
import { PdfAiSettingsSection } from '../templates/PdfParsers';
import { Section } from '../ui/Card';
import { Notice } from '../ui/Notice';
import { ModelSelect } from './ModelSelect';
import { ProviderSection } from './ProviderSection';

export function AiTab() {
  const { toastError } = useToast();
  const { data: aiSettings } = useAiSettings();
  const { data: modelData } = useAiModel();
  const { data: aiImport } = useAiImportSetting();
  const saveAiImport = useSaveAiImportSetting();
  const [showBrowser, setShowBrowser] = useState(false);

  const isOpenRouter = aiSettings?.provider === 'openrouter';
  const providerLabel = aiSettings?.providers.find(p => p.id === aiSettings.provider)?.label ?? 'OpenRouter';
  const allowed = !!aiImport?.allowed;

  return (
    <div className="space-y-8">
      <ProviderSection />

      <Section title="KI-Modell">
        <p className="text-[13px] text-text-2 mb-4 leading-relaxed">Für Kategorien, Import und Chat.</p>
        {modelData && !modelData.hasApiKey && <Notice tone="warn" className="mb-4">Richte zuerst oben den KI-Anbieter ein.</Notice>}
        {modelData?.listError && <Notice tone="warn" className="mb-4">Modellliste nicht abrufbar: {modelData.listError}</Notice>}
        <ModelSelect isOpenRouter={isOpenRouter} onBrowse={() => setShowBrowser(true)} />
        {isOpenRouter && (
          <p className="mt-3 text-[11px] text-text-3 leading-relaxed">
            <Shield size={10} className="inline text-accent mr-1" />
            Schild = Zero Data Retention: Der Anbieter speichert nichts.
          </p>
        )}
      </Section>

      <Section title="KI beim Import">
        <button
          type="button"
          role="switch"
          aria-checked={allowed}
          onClick={() => saveAiImport.mutate(!allowed, { onError: (err) => toastError(err) })}
          disabled={saveAiImport.isPending}
          className={`w-full flex items-center justify-between gap-4 text-left cursor-pointer disabled:opacity-50`}
        >
          <span>
            <span className="flex items-center gap-2 mb-1">
              <Brain size={15} className={allowed ? 'text-accent' : 'text-text-3'} />
              <span className="text-[13px] text-text font-medium">KI beim Import erlauben</span>
            </span>
            <span className="block text-[12px] text-text-3 leading-relaxed">
              PDFs gehen ganz an {providerLabel}, von unbekannten CSV-Formaten nur die ersten Zeilen. Freigeschaltete PDF-Vorlagen brauchen keine KI.
            </span>
          </span>
          <span className={`relative shrink-0 w-11 h-6 rounded-full transition-colors duration-200 ${allowed ? 'bg-accent' : 'bg-border-2'}`}>
            <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-on-accent shadow-xs transition-transform duration-200 ${allowed ? 'translate-x-5' : 'translate-x-0'}`} />
          </span>
        </button>
      </Section>

      <PdfAiSettingsSection />

      {isOpenRouter && <ModelBrowserDialog open={showBrowser} onClose={() => setShowBrowser(false)} />}
    </div>
  );
}
